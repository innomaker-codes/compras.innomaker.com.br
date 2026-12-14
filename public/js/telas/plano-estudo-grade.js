export const DIAS_ESTUDO=[{dia:1,nome:'Seg'},{dia:2,nome:'Ter'},{dia:3,nome:'Qua'},{dia:4,nome:'Qui'},{dia:5,nome:'Sex'},{dia:6,nome:'Sáb'},{dia:0,nome:'Dom'}];
const normal=s=>String(s||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
const dias={seg:1,segunda:1,ter:2,terca:2,qua:3,quarta:3,qui:4,quinta:4,sex:5,sexta:5,sab:6,sabado:6,dom:0,domingo:0};
const hora=m=>`${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`;
const valido=(a,b)=>Number.isInteger(a)&&Number.isInteger(b)&&a>=420&&b<=1260&&b>a&&a%30===0&&b%30===0;
const unicas=aulas=>[...new Map(aulas.map(a=>[`${a.dia}-${a.inicio}-${a.fim}`,a])).values()].sort((a,b)=>(a.dia||7)-(b.dia||7)||a.inicio-b.inicio);

export function lerAulasManuais(texto) {
  const aulas=[];
  for(const [i,linha] of String(texto||'').split('\n').entries()) {
    if(!linha.trim())continue;
    const m=/^(seg(?:unda)?|ter(?:ca)?|qua(?:rta)?|qui(?:nta)?|sex(?:ta)?|sab(?:ado)?|dom(?:ingo)?)(?:-feira)?\s+(\d{1,2})[:h](\d{2})\s*(?:-|–|—|a|ate)\s*(\d{1,2})[:h](\d{2})$/.exec(normal(linha));
    const inicio=m ? Number(m[2])*60+Number(m[3]) : -1, fim=m ? Number(m[4])*60+Number(m[5]) : -1;
    if(!m || Number(m[3])>59 || Number(m[5])>59 || !valido(inicio,fim))throw Error(`Linha ${i+1}: use, por exemplo, Seg 18:00-20:00. As aulas devem ficar entre 07h e 21h, em blocos de 30 min.`);
    aulas.push({dia:dias[m[1]],inicio,fim});
  }
  return unicas(aulas);
}

// Identifica colunas pelo cabeçalho e reúne fragmentos do texto de cada célula antes de ler os horários.
export function aulasDaTabelaPdf(items) {
  const textos=items.filter(i=>i.str?.trim()).map(i=>({texto:i.str.trim(),x:i.transform[4]+(i.width||0)/2,y:i.transform[5]}));
  const cabecalhos=textos.filter(t=>Object.hasOwn(dias,normal(t.texto).replace('-feira','')));
  const grupos=[];
  for(const c of cabecalhos){let g=grupos.find(g=>Math.abs(g.y-c.y)<5);if(!g){g={y:c.y,colunas:[]};grupos.push(g);}if(!g.colunas.some(x=>normal(x.texto)===normal(c.texto)))g.colunas.push(c);}
  const grupo=grupos.filter(g=>g.colunas.length>=3).sort((a,b)=>b.colunas.length-a.colunas.length||b.y-a.y)[0];
  if(!grupo)return [];
  const colunas=grupo.colunas.sort((a,b)=>a.x-b.x),celulas=[];
  for(const t of textos.filter(t=>t.y<grupo.y-5)){
    const c=colunas.findIndex((c,i)=>t.x>=(i ? (colunas[i-1].x+c.x)/2 : c.x-(colunas[1].x-c.x)/2)&&t.x<(i<colunas.length-1 ? (c.x+colunas[i+1].x)/2 : c.x+(c.x-colunas[i-1].x)/2));
    if(c<0)continue;
    let celula=celulas.find(x=>x.coluna===c&&Math.abs(x.y-t.y)<4);
    if(!celula){celula={coluna:c,y:t.y,textos:[]};celulas.push(celula);}celula.textos.push(t);
  }
  const aulas=[];
  for(const c of celulas){
    const texto=c.textos.sort((a,b)=>a.x-b.x).map(t=>t.texto).join(' ');
    for(const m of texto.matchAll(/(\d{1,2})\s*[:h]\s*(\d{2})\s*(?:-|–|—|\/|a|até)\s*(\d{1,2})\s*[:h]\s*(\d{2})/gi)){
      const inicio=Number(m[1])*60+Number(m[2]),fim=Number(m[3])*60+Number(m[4]);
      if(Number(m[2])<=59&&Number(m[4])<=59&&valido(inicio,fim))aulas.push({dia:dias[normal(colunas[c.coluna].texto).replace('-feira','')],inicio,fim});
    }
  }
  return unicas(aulas);
}

export function gerarGradeEstudo({aulas,horasSemanais,inicio='08:00',almoco=12,diasDisponiveis=[1,2,3,4,5],limpar=true,blocosAtuais={}}) {
  const alvo=Number(String(horasSemanais).replace(',','.'))*60;
  if(!Number.isInteger(alvo)||alvo<60||alvo>4800||alvo%30!==0)throw Error('Informe de 1 a 80 horas semanais, em múltiplos de meia hora.');
  if(!/^(0[7-9]|10):[03]0$|^11:00$/.test(inicio))throw Error('Escolha o início preferido entre 07:00 e 11:00.');
  if(![11,12,13].includes(Number(almoco)))throw Error('Escolha o horário de almoço.');
  const disponiveis=DIAS_ESTUDO.map(d=>d.dia).filter(d=>diasDisponiveis.includes(d));
  if(!disponiveis.length)throw Error('Escolha pelo menos um dia disponível para trabalhar.');
  if(!aulas?.length)throw Error('Selecione um PDF com horários ou informe as aulas para conferência.');
  if(aulas.some(a=>!Number.isInteger(a.dia)||a.dia<0||a.dia>6||!valido(a.inicio,a.fim)))throw Error('Há aulas com dia ou horário inválido.');
  const blocos=limpar ? {} : {...blocosAtuais};
  for(const a of aulas)for(let m=a.inicio;m<a.fim;m+=30)blocos[`${a.dia}-${hora(m)}`]='E';
  const primeira=Number(inicio.slice(0,2))*60+Number(inicio.slice(3)), pausa=Number(almoco)*60;
  let faltam=alvo-Object.values(blocos).filter(v=>v==='T').length*30;
  if(faltam<0)throw Error('A grade atual já tem mais horas de trabalho que a carga informada. Aumente a carga ou marque a opção de limpar a grade.');
  while(faltam>0){
    let adicionou=false;
    for(const dia of disponiveis){
      for(let m=primeira;m<1260;m+=30){
        const chave=`${dia}-${hora(m)}`;
        if(m===pausa||m===pausa+30||blocos[chave])continue;
        blocos[chave]='T';faltam-=30;adicionou=true;break;
      }
      if(!faltam)break;
    }
    if(!adicionou)throw Error('Não há horários livres suficientes para a carga informada. Ajuste os dias, o início ou as horas semanais.');
  }
  for(const dia of disponiveis)if(Object.entries(blocos).some(([k,v])=>k.startsWith(`${dia}-`)&&v==='T'))for(const m of [pausa,pausa+30])blocos[`${dia}-${hora(m)}`]??='A';
  const plano=unicas(aulas).map(a=>`${DIAS_ESTUDO.find(d=>d.dia===a.dia).nome} ${hora(a.inicio)}-${hora(a.fim)}`);
  if(plano.length>30)throw Error('O plano aceita até 30 faixas de aulas. Agrupe os horários consecutivos do mesmo dia.');
  return {blocos,plano};
}
