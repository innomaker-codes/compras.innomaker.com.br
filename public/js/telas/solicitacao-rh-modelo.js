export const horaFolga=m=>`${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`;
export const TODAS_HORAS_FOLGA=Array.from({length:48},(_,i)=>horaFolga(i*30));
export function normalizarPeriodosFolga(entrada) {
  if(!Array.isArray(entrada)||!entrada.length||entrada.length>31)throw Error('Adicione de 1 a 31 datas com os horários da ausência.');
  const vistos=new Set();
  return entrada.map(p=>{
    if(!/^\d{4}-\d{2}-\d{2}$/.test(p?.data)||!Number.isFinite(Date.parse(p.data+'T00:00:00Z'))||new Date(p.data+'T00:00:00Z').toISOString().slice(0,10)!==p.data)throw Error('Informe uma data válida para cada ausência.');
    if(vistos.has(p.data))throw Error('A mesma data foi adicionada mais de uma vez.');vistos.add(p.data);
    if(!Array.isArray(p.blocos)||!p.blocos.length||p.blocos.length>48||p.blocos.some(h=>!/^([01]\d|2[0-3]):(00|30)$/.test(h))||new Set(p.blocos).size!==p.blocos.length)throw Error('Selecione os blocos de 30 minutos de cada data, sem repetir horários.');
    return {data:p.data,blocos:[...p.blocos].sort()};
  }).sort((a,b)=>a.data.localeCompare(b.data));
}
export function linkComprovante(valor) {
  const texto=String(valor||'').trim();if(!texto)return null;
  try{const u=new URL(texto);if(['https:','http:'].includes(u.protocol)&&!u.username&&!u.password&&texto.length<=2000)return u.href;}catch{}
  throw Error('Informe um link válido para o comprovante, começando com https:// ou http://.');
}
export const totalMinutosFolga=periodos=>periodos.reduce((s,p)=>s+p.blocos.length*30,0);
export function faixasFolga(blocos) {
  const faixas=[];
  for(const hora of [...blocos].sort()){
    const m=Number(hora.slice(0,2))*60+Number(hora.slice(3));
    if(faixas.at(-1)?.[1]===m)faixas.at(-1)[1]=m+30;
    else faixas.push([m,m+30]);
  }
  return faixas.map(([a,b])=>`${horaFolga(a)}–${horaFolga(b)}`).join(', ');
}
