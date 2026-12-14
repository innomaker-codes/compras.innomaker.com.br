import {createHash} from 'node:crypto';
import {dataISO} from '../lib/http.js';
const mat=s=>String(s||'').replace(/^0+/,'');
const campos=['Domingo','Segunda','Terca','Quarta','Quinta','Sexta','Sabado'];
const data=s=>dataISO(/^\d{2}\/\d{2}\/\d{4}$/.test(s)?s.split('/').reverse().join('-'):s,'Vigência importada');

export function prepararHorarios(fonte,pessoas,ajustes={}) {
  const [h,...rows]=fonte.values;
  for(const k of ['Matricula','DataInicioVigencia','DataFimVigencia',...campos.map(k=>k+'Minutos')])if(!h.includes(k))throw Error(`Falta a coluna ${k}.`);
  const versoes=[],ignorados=[];
  const vistos=new Set();
  for(const [i,raw] of rows.entries()){
    const r=Object.fromEntries(h.map((k,j)=>[k,raw[j]||'']));
    const p=pessoas.find(p=>mat(p.matricula)===mat(r.Matricula));
    if(!p){ignorados.push(i+2);continue;}
    const inicio=data(r.DataInicioVigencia),fim=r.DataFimVigencia?data(r.DataFimVigencia):null;
    if(fim&&fim<inicio)throw Error(`Linha ${i+2}: fim anterior ao início.`);
    const minutos=Object.fromEntries(campos.map((k,d)=>{
      if(!/^\d+$/.test(r[k+'Minutos']))throw Error(`Linha ${i+2}: minutos inválidos.`);
      const m=Number(r[k+'Minutos']);if(m>1440)throw Error(`Linha ${i+2}: duração maior que 24 horas.`);return[d,m];
    }));
    if(Object.values(minutos).reduce((s,m)=>s+m,0)!==Number(r.CargaSemanalMinutos))throw Error(`Linha ${i+2}: total semanal divergente.`);
    const assinatura=createHash('sha256').update(JSON.stringify(raw)).digest('hex');
    if(vistos.has(assinatura))continue;vistos.add(assinatura);
    let confirmacao='';
    const ajuste=ajustes[p.matricula]?.[inicio];
    if(ajuste){
      if(![0,1,2,3,4,5,6].every(d=>Number.isInteger(ajuste[d])&&ajuste[d]>=0&&ajuste[d]<=1440))throw Error('Ajuste dos horários inválido.');
      Object.assign(minutos,ajuste);confirmacao='Carga confirmada pelo usuário: 20 horas semanais.';
    }
    const url=/^https:\/\/docs.google.com\/spreadsheets\/d\/[\w-]+/.test(r.LinkPlanilhaHorarios)?r.LinkPlanilhaHorarios:null;
    versoes.push({matricula:p.matricula,inicio,fim,minutos,url,confirmacao,origem:`google-rh:Jornadas_Previstas:${assinatura}`,linha:i+2});
  }
  return {versoes:versoes.sort((a,b)=>a.inicio.localeCompare(b.inicio)||a.linha-b.linha),ignorados};
}

export async function importarHorariosRh(db,pacote,{aplicar=false}={}) {
  const {fonte,pessoas,ajustes={}}=pacote;
  const plano=prepararHorarios(fonte,pessoas,ajustes);
  const digest=createHash('sha256').update(JSON.stringify(pacote)).digest('hex');
  return db.tx(async q=>{
    const repetida=(await q.query('select resumo from rh_importacoes where digest=$1',[digest])).rows[0];
    if(repetida)return {...repetida.resumo,repetida:true};
    const usuarios=(await q.query('select usuario_id,matricula from rh_funcionarios')).rows;
    for(const v of plano.versoes)if(!usuarios.some(u=>u.matricula===v.matricula))throw Error(`Matrícula ${v.matricula} não cadastrada.`);
    const resumo={versoes:plano.versoes.length,funcionarios:new Set(plano.versoes.map(v=>v.matricula)).size,inativos_ignorados:plano.ignorados.length,aplicado:aplicar};
    if(!aplicar)return resumo;
    for(const v of plano.versoes){
      const uid=usuarios.find(u=>u.matricula===v.matricula).usuario_id;
      const existente=(await q.query('select id,minutos_dia from rh_planilhas where origem_legada=$1',[v.origem])).rows[0];
      if(existente){if(JSON.stringify(existente.minutos_dia)!==JSON.stringify(v.minutos)){
        // Comparação por dia: jsonb não preserva a ordem das propriedades.
        if(![0,1,2,3,4,5,6].every(d=>existente.minutos_dia[d]===v.minutos[d]))throw Error('Uma versão já importada tem valores diferentes. Confira antes de substituir.');
      }continue;}
      const periodo=`${v.inicio.slice(0,4)}.${Number(v.inicio.slice(5,7))<=6?1:2}`;
      await q.query(`insert into rh_planilhas(usuario_id,periodo,vigencia,vigencia_fim,blocos,minutos_dia,rotulo,plano,fonte_url,origem_legada)
        values($1,$2,$3,$4,'{}',$5,$6,$7,$8,$9)`,[uid,periodo,v.inicio,v.fim,JSON.stringify(v.minutos),
        v.confirmacao?'Horário importado · carga confirmada':'Horário previsto importado',JSON.stringify(v.confirmacao?[v.confirmacao]:[]),v.url,v.origem]);
    }
    await q.query('insert into rh_importacoes(digest,resumo,origem) values($1,$2,$3)',[digest,JSON.stringify(resumo),JSON.stringify(pacote)]);
    await q.query("insert into auditoria(entidade,entidade_id,acao,motivo,depois) values('rh_importacao',$1,'IMPORTAR','Horários previstos antigos; início mais recente define a vigência',$2)",[digest,JSON.stringify(resumo)]);
    return resumo;
  });
}
