import {createHash} from 'node:crypto';
import {dataISO} from '../lib/http.js';
import {feriadosDoAno,semearFeriados} from '../lib/feriados.js';
const normal=v=>String(v||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
const matricula=v=>String(v||'').replace(/^0+/,'');
export const linhasLegadas=fonte=>{const[h=[],...rows]=fonte?.values||[];return rows.map((r,i)=>({...Object.fromEntries(h.map((k,j)=>[k,r[j]??''])),_linha:i+2})).filter(r=>Object.entries(r).some(([k,v])=>k!=='_linha'&&v!==''&&v!==null));};
const dia=v=>dataISO(String(v).slice(0,10),'Data da origem');
const link=v=>/^https?:\/\/\S+$/.test(String(v))?String(v):null;
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');

export function prepararCreditosLegados(fonte,pessoas){
  const creditos=[],ignorados=[],pendencias=[],ids=new Map();
  for(const r of linhasLegadas(fonte)){
    const candidatos=pessoas.filter(p=>matricula(p.matricula)===matricula(r.Matricula));
    if(!candidatos.length){ignorados.push({linha:r._linha,motivo:'Pessoa fora dos ativos selecionados'});continue;}
    const p=candidatos[0];
    if(candidatos.length!==1||!(normal(p.nome)===normal(r.Nome)||[p.email,p.email_corporativo,...(p.origem?.[16]||'').split(/\s+/)].some(e=>e&&normal(e)===normal(r.Email)))){
      pendencias.push({linha:r._linha,motivo:'Conferir identidade do crédito'});continue;
    }
    try{
      if(!r.IDCredito||!Number.isFinite(Number(r.QuantidadeHoras)))throw Error('Crédito sem identificador ou quantidade válida');
      const original=String(r.QuantidadeHoras),texto=normal(`${r.Motivo} ${r.Observacao}`);
      const classificacao=Number(r.QuantidadeHoras)<0||normal(r.Origem).includes('remocao')?'ESTORNO':/mes de|mesmo mes|banco de horas.*(setembro|outubro)|horas trabalhadas.*(abril|maio|junho|julho)/.test(texto)?'FECHAMENTO_MENSAL':/autorizad|estaleiro|somatorio|durante as ferias|engano nas anotacoes/.test(texto)?'ESPECIAL':'CONFERIR';
      const c={origem:`google-rh:Creditos:${r.IDCredito}`,matricula:p.matricula,data:dia(r.DataCredito),competencia:r.Competencia?dia(r.Competencia).slice(0,7)+'-01':null,
        quantidade_original:original,tipo_original:String(r.TipoCredito),classificacao,motivo:String(r.Motivo),observacao:String(r.Observacao),responsavel:String(r.LancadoPor||r.EmailLancador),comprovante_url:link(r.ComprovanteURL),status_original:String(r.Status),fonte:r};
      if(ids.has(c.origem)){if(hash(ids.get(c.origem))!==hash(c))throw Error('Mesmo ID de crédito com informações divergentes');continue;}
      ids.set(c.origem,c);creditos.push(c);
    }catch(e){pendencias.push({linha:r._linha,motivo:e.message});}
  }
  return{creditos,ignorados,pendencias};
}

export async function importarComplementoRh(db,{creditos,eventos},{aplicar=false}={}){
  return db.tx(async q=>{
    const funcionarios=(await q.query("select f.usuario_id,f.matricula,u.ativo,u.excluido from rh_funcionarios f join usuarios u on u.id=f.usuario_id")).rows;
    const prontos=[];
    for(const c of creditos){const fs=funcionarios.filter(f=>matricula(f.matricula)===matricula(c.matricula));
      if(fs.length!==1||!fs[0].ativo||fs[0].excluido)throw Error(`Matrícula ${c.matricula}: confira o cadastro ativo antes de importar créditos.`);
      const existe=(await q.query('select usuario_id from rh_creditos_legados where origem=$1',[c.origem])).rows[0];if(existe&&existe.usuario_id!==fs[0].usuario_id)throw Error('O crédito já está vinculado a outra pessoa. Confira a origem.');prontos.push({c,uid:fs[0].usuario_id});
    }
    const avisos=[],feriados=[],agenda=[];
    for(const e of eventos){
      if(!e.titulo?.trim()||!e.inicio||!e.fim){avisos.push('Linha sem título/data preservada fora da importação.');continue;}
      dia(e.inicio);dia(e.fim);if(e.fim<e.inicio)throw Error('Período de evento inválido.');
      const origem='rh-eventos:'+hash([normal(e.tipo),normal(e.titulo),e.inicio,e.fim]);
      if(e.feriado){if(e.inicio!==e.fim)throw Error('Feriado precisa ter um dia definido.');feriados.push({...e,origem});}
      else agenda.push({...e,origem});
    }
    const resumo={creditos_historicos:prontos.length,creditos_aplicados_ao_saldo:0,feriados:feriados.length,eventos:agenda.length,avisos,aplicado:aplicar};
    if(!aplicar)return resumo;
    for(const{c,uid}of prontos)await q.query(`insert into rh_creditos_legados(usuario_id,origem,data,competencia,quantidade_original,tipo_original,classificacao,motivo,observacao,responsavel,comprovante_url,status_original,fonte)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) on conflict(origem) do update set data=excluded.data,competencia=excluded.competencia,quantidade_original=excluded.quantidade_original,tipo_original=excluded.tipo_original,classificacao=excluded.classificacao,motivo=excluded.motivo,observacao=excluded.observacao,responsavel=excluded.responsavel,comprovante_url=excluded.comprovante_url,status_original=excluded.status_original,fonte=excluded.fonte,atualizado_em=now()`,
      [uid,c.origem,c.data,c.competencia,c.quantidade_original,c.tipo_original,c.classificacao,c.motivo,c.observacao,c.responsavel,c.comprovante_url,c.status_original,JSON.stringify(c.fonte)]);
    for(const e of feriados){
      const existente=(await q.query('select id,conta from feriados where data=$1 order by conta desc,id limit 1',[e.inicio])).rows[0];
      if(existente){if(!existente.conta)avisos.push(`${e.inicio}: feriado existente desmarcado pelo ADM; configuração preservada.`);continue;}
      const padrao=feriadosDoAno(Number(e.inicio.slice(0,4))).find(f=>f.data===e.inicio);
      await q.query("insert into feriados(data,nome,abrangencia,conferir,observacao,origem_legada,chave) values($1,$2,$3,$4,$5,$6,$7) on conflict(origem_legada) do nothing",[e.inicio,e.titulo,padrao?.abrangencia||'EMPRESA',Boolean(padrao?.conferir),'Calendário fornecido pelo RH. '+(e.observacao||''),e.origem,padrao?.chave||null]);
    }
    // Completa os padrões que o próprio sistema já mantém; uma carga parcial não deve impedir
    // a rotina anual de incluir Natal/Ano-Novo só por já existir uma chave do mesmo ano.
    if(feriados.length)await semearFeriados(q,[...new Set(feriados.map(e=>Number(e.inicio.slice(0,4))))]);
    for(const e of agenda){
      const modo=e.hora_inicio&&e.hora_fim?'HORAS':e.inicio!==e.fim?'PERIODO':'DIA';
      const tipoNome=e.tipo==='Trabalho'?'Trabalho normal':e.tipo;
      let tipo=(await q.query('select * from rh_tipos_evento where lower(nome)=lower($1)',[tipoNome])).rows[0];
      if(tipo&&(tipo.modo!==modo||tipo.abona!==Boolean(e.abona)||tipo.dobra)){const nome=`${tipoNome} — calendário importado (${modo.toLowerCase()})`;tipo=(await q.query('select * from rh_tipos_evento where nome=$1',[nome])).rows[0];if(!tipo)tipo=(await q.query('insert into rh_tipos_evento(nome,modo,abona,dobra) values($1,$2,$3,false) returning *',[nome,modo,Boolean(e.abona)])).rows[0];}
      if(!tipo)tipo=(await q.query('insert into rh_tipos_evento(nome,modo,abona,dobra) values($1,$2,$3,false) returning *',[tipoNome,modo,Boolean(e.abona)])).rows[0];
      const igual=(await q.query('select id from rh_eventos where usuario_id is null and titulo=$1 and data=$2 and data_fim=$3 and ativo',[e.titulo,e.inicio,e.fim])).rows[0];
      if(!igual)await q.query(`insert into rh_eventos(titulo,tipo_id,data,data_fim,hora_inicio,hora_fim,descricao,origem_legada) values($1,$2,$3,$4,$5,$6,$7,$8) on conflict(origem_legada) where origem_legada is not null do nothing`,[e.titulo,tipo.id,e.inicio,e.fim,e.hora_inicio||null,e.hora_fim||null,[e.observacao,e.local&&`Local: ${e.local}`,e.retorno&&`Retorno: ${e.retorno}`,e.hora_inicio&&!e.hora_fim?'Horário final não informado na origem.':''].filter(Boolean).join('\n'),e.origem]);
    }
    await q.query("insert into auditoria(entidade,entidade_id,acao,motivo,depois) values('rh_importacao','complemento','IMPORTAR','Histórico de créditos sem efeito financeiro e calendário fornecido pelo RH',$1)",[JSON.stringify(resumo)]);
    return resumo;
  });
}
