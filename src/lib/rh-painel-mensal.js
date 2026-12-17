import {hojeISO,erro} from './http.js';
import {jornadaNaData,minutosDaSemana} from './rh-banco.js';
import {conferirDiaPonto} from './rh-ponto-conferencia.js';
import {emBrasilia} from './pontofacil.js';

export function periodoMensalRh(mes){
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(mes))||mes<'2000-01'||mes>'2100-12')throw erro(400,'Selecione uma competência válida.');
  const [ano,m]=mes.split('-').map(Number);return {mes,de:`${mes}-01`,ate:new Date(Date.UTC(ano,m,0)).toISOString().slice(0,10)};
}
export async function painelMensalRh(q,mes,{dadosBanco,hoje=hojeISO()}={}){
  const periodo=periodoMensalRh(mes),agora=emBrasilia(new Date().toISOString());
  const funcionarios=(await q.query(`select f.*,f.admissao::text as admissao,f.efetivacao::text as efetivacao,f.banco_inicio::text as banco_inicio,f.readmitido_em::text as readmitido_em,
    coalesce(nullif(x.dados->>'nome_completo',''),u.nome) as nome,u.email,x.dados from rh_funcionarios f join usuarios u on u.id=f.usuario_id left join rh_fichas x on x.usuario_id=f.usuario_id
    where not u.excluido and (f.admissao is null or f.admissao<=$2) and (f.desligamento is null or f.desligamento>=$1)
    and (u.ativo or (f.desligamento is not null and f.desligamento>=$1)) order by u.nome`,[periodo.de,periodo.ate])).rows;
  const pessoas=[];
  for(const f of funcionarios){
    const b=await dadosBanco(q,f,periodo.de,periodo.ate),credito=(await q.query(`select coalesce(sum(coalesce(minutos,round(horas*60))),0)::int as minutos from rh_creditos
      where usuario_id=$1 and coalesce(competencia,date_trunc('month',data)::date)=$2 and data<=$3 and ($4::date is null or data>=$4) and ($5::date is null or data>=$5)`,[f.usuario_id,periodo.de,hoje,f.readmitido_em||null,b.fechamento_oficial?.virada||null])).rows[0].minutos;
    const dias=b.dias.map(d=>({...d,avisos:conferirDiaPonto({data:d.data,marcacoes:d.marcacoes,hoje,agora:agora.hora,jornada:jornadaNaData(b.jornadas,d.data),previsto:d.previsto,abono:d.abono,inicioBanco:b.inicio_banco}).map(a=>({...a,funcionario:f.nome}))}));
    const j=jornadaNaData(b.jornadas,periodo.ate<hoje?periodo.ate:hoje),carga=j?minutosDaSemana(j):0;
    const avisos=dias.flatMap(d=>d.avisos);
    if(f.registra_ponto&&!f.ponto_id)avisos.push({data:periodo.de,funcionario:f.nome,codigo:'SEM_VINCULO',problema:'Funcionário sem vínculo com o Chronos/PontoFácil.',acao:'Vincule no cadastro do RH antes do fechamento.',nivel:'ERRO'});
    if(f.registra_ponto&&!b.inicio_banco)avisos.push({data:periodo.de,funcionario:f.nome,codigo:'SEM_PRIMEIRA_BATIDA',problema:'Ainda não há primeira batida para iniciar a apuração.',acao:'Atualize as batidas e confira o vínculo.',nivel:'AVISO'});
    const pendentes=(await q.query("select count(*)::int as n from rh_ajustes_ponto where usuario_id=$1 and estado='PENDENTE' and data between $2 and $3",[f.usuario_id,periodo.de,periodo.ate])).rows[0].n;
    if(pendentes)avisos.push({data:periodo.de,funcionario:f.nome,codigo:'AJUSTE_PENDENTE',problema:`${pendentes} ajuste(s) aguardando conclusão.`,acao:'Confira em Aprovações antes do fechamento.',nivel:'AVISO'});
    const p={usuario_id:f.usuario_id,nome:f.nome,email:f.email,matricula:f.matricula,departamento:f.departamento,cargo:f.cargo,vinculo:f.vinculo,ponto_id:f.ponto_id,registra_ponto:f.registra_ponto,pasta_url:f.pasta_url,
      carga_semanal_min:carga,carga_contratual_min:Math.round(Number(f.dados?.carga_semanal||0)*60),inicio_banco:b.inicio_banco,dias,avisos,
      previsto:b.periodo.previsto,trabalhado:b.periodo.trabalhado,creditado:b.periodo.creditado,abono:b.periodo.abono,resultado:b.periodo.saldo,
      lancamentos_min:f.registra_ponto?Number(credito):0,saldo_mensal:f.registra_ponto?b.periodo.saldo+Number(credito):null,saldo_atual:f.registra_ponto?b.saldo:null,
      extra_trabalhado_min:Math.max(0,b.periodo.trabalhado-b.periodo.previsto)};
    pessoas.push(p);
  }
  const comBanco=pessoas.filter(p=>p.registra_ponto),totais={previsto:0,trabalhado:0,creditado:0,abono:0,resultado:0,lancamentos_min:0,saldo_mensal:0,saldo_atual:0};
  for(const p of comBanco)for(const k of Object.keys(totais))totais[k]+=p[k];
  return {...periodo,apurado_ate:periodo.ate<hoje?periodo.ate:hoje,previa:periodo.ate>=hoje,pessoas,totais,
    indicadores:{funcionarios:pessoas.length,com_banco:comBanco.length,sem_banco:pessoas.length-comBanco.length,com_alerta:comBanco.filter(p=>p.avisos.length).length,acima_previsto:comBanco.filter(p=>p.extra_trabalhado_min>0).length},
    ranking:comBanco.filter(p=>p.extra_trabalhado_min>0).sort((a,b)=>b.extra_trabalhado_min-a.extra_trabalhado_min).map(p=>({usuario_id:p.usuario_id,nome:p.nome,extra_min:p.extra_trabalhado_min,trabalhado:p.trabalhado,previsto:p.previsto}))};
}
