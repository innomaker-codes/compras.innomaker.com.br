const normal=v=>String(v??'').normalize('NFD').replace(/\p{M}/gu,'').trim().toLowerCase();
const dias=['segunda-feira','terca-feira','quarta-feira','quinta-feira','sexta-feira','sabado','domingo'];
const chaveCor=cor=>cor?['red','green','blue'].map(k=>Math.round((cor[k]||0)*255)):null;
const verde=cor=>cor&&cor.every((n,i)=>Math.abs(n-[217,234,211][i])<=2);
const vermelho=cor=>cor&&cor.every((n,i)=>Math.abs(n-[244,204,204][i])<=2);
const texto=c=>c?.formattedValue??c?.userEnteredValue?.stringValue??'';
function minuto(c){
  const m=/^(\d{1,2})[h:](\d{1,2})\s*$/i.exec(String(texto(c)).trim());
  if(m){const h=Number(m[1]),min=Number(m[2]);return h<24&&[0,30].includes(min)?h*60+min:null;}
  const n=c?.userEnteredValue?.numberValue;
  if(typeof n==='number'&&n>=0&&n<1&&Math.abs(n*1440-Math.round(n*48)*30)<0.001)return Math.round(n*48)*30;
  return null;
}

// As cores são a legenda de trabalho da fonte: muitas grades antigas têm células
// verdes sem texto. Nunca transforma células em branco, almoço ou aulas em trabalho.
export function lerGradeGoogle(aba){
  const celulas=new Map();
  for(const grade of aba.grid||[])for(const[i,row]of(grade.rowData||[]).entries())for(const[j,c]of(row.values||[]).entries())celulas.set(`${(grade.startRow||0)+i}:${(grade.startColumn||0)+j}`,c);
  let cabecalho;
  for(const[k,c]of celulas){if(normal(texto(c))!==dias[0])continue;const[linha,coluna]=k.split(':').map(Number);if(dias.every((d,i)=>normal(texto(celulas.get(`${linha}:${coluna+i}`)))===d))cabecalho={linha,coluna};}
  if(!cabecalho)throw Error(`Aba ${aba.titulo}: cabeçalho dos sete dias não encontrado.`);
  const blocos={},minutos=Object.fromEntries([0,1,2,3,4,5,6].map(d=>[d,0])),vistos=new Set();
  const maxLinha=Math.max(...[...celulas.keys()].map(k=>Number(k.split(':')[0])));
  let linhas=0,ultimo=null;
  for(let linha=cabecalho.linha+1;linha<=maxLinha;linha++){
    const m=minuto(celulas.get(`${linha}:${cabecalho.coluna-1}`));if(m==null)continue;
    if(vistos.has(m)||ultimo!=null&&m!==ultimo+30)throw Error(`Aba ${aba.titulo}: a coluna de horas deve seguir blocos consecutivos de 30 minutos.`);vistos.add(m);linhas++;ultimo=m;
    for(let col=0;col<7;col++){
      const c=celulas.get(`${linha}:${cabecalho.coluna+col}`),valor=normal(texto(c)),cor=chaveCor(c?.effectiveFormat?.backgroundColor);
      let tipo='';
      if(valor==='trabalho'||!valor&&verde(cor))tipo='T';
      else if(/^almoco(?:\s|$)/.test(valor))tipo='A';
      else if(valor||vermelho(cor))tipo='E';
      if(!tipo)continue;
      const d=(col+1)%7,hora=`${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`;
      blocos[`${d}-${hora}`]=tipo;if(tipo==='T')minutos[d]+=30;
    }
  }
  if(!linhas)throw Error(`Aba ${aba.titulo}: coluna de horários de 30 minutos não encontrada.`);
  return{blocos,minutos,total:Object.values(minutos).reduce((s,m)=>s+m,0),linhas};
}

export function prepararGradesGoogle(snapshot,pessoas,versoes,referencia){
  const grades=[],pendencias=[];
  for(const p of pessoas){
    const fonte=snapshot.planilhas.filter(s=>normal(s.nome)===normal(p.nome));
    if(fonte.length!==1){pendencias.push(`${p.nome}: fonte individual ausente ou ambígua.`);continue;}
    const f=fonte[0],atuais=versoes.filter(v=>v.matricula===p.matricula&&v.inicio<=referencia&&(!v.fim||v.fim>=referencia));
    const vigente=atuais.sort((a,b)=>a.inicio.localeCompare(b.inicio)||a.linha-b.linha).at(-1);
    if(!vigente){pendencias.push(`${p.nome}: falta a vigência atual da jornada.`);continue;}
    const aba=[...f.abas].sort((a,b)=>a.indice-b.indice)[0];
    let grade;try{grade=lerGradeGoogle(aba);}catch(e){pendencias.push(`${p.nome}: ${e.message}`);continue;}
    if(![0,1,2,3,4,5,6].every(d=>grade.minutos[d]===vigente.minutos[d])){pendencias.push(`${p.nome}: os blocos da aba mais recente (${aba.titulo}) divergem da carga diária vigente.`);continue;}
    if(!grade.total){pendencias.push(`${p.nome}: a grade atual não tem blocos de trabalho.`);continue;}
    if(!vigente.url?.includes(`/d/${f.id}/`)){pendencias.push(`${p.nome}: link da vigência atual diverge da planilha informada.`);continue;}
    grades.push({matricula:p.matricula,nome:p.nome,inicio:vigente.inicio,fim:vigente.fim,blocos:grade.blocos,minutos:grade.minutos,
      fonte_url:`https://docs.google.com/spreadsheets/d/${f.id}/edit#gid=${aba.id}`,aba:aba.titulo,aba_id:aba.id,
      referencia,fonte_modificada_em:f.modificado_em});
  }
  return{versao:1,grades,pendencias};
}
