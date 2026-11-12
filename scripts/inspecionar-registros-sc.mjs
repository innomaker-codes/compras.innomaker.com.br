import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
const source=JSON.parse(fs.readFileSync('data/importacao-sc/origem.json','utf8'));
const sheet=source.abas.find(s=>s.nome==='_S9_Registros');
const rows=sheet.linhas.slice(1).map(r=>Object.fromEntries(Object.entries(r.celulas).map(([k,v])=>[k.replace(/\d+$/,''),v])));
const groups=new Map();
const commits=new Set(rows.filter(r=>r.C==='__COMMIT'&&r.D===r.B).map(r=>JSON.stringify([r.A,r.B])));
let uncommitted=0;
for(const r of rows){
  if(r.C==='__COMMIT')continue;
  if(!commits.has(JSON.stringify([r.A,r.B]))){uncommitted++;continue;}
  const k=JSON.stringify([r.A,r.B,r.C,r.D]); if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r);
}
const latest=new Map(), errors=[];
for(const parts of groups.values()) {
  const first=parts[0];
  try {
    parts.sort((a,b)=>Number(a.E)-Number(b.E));
    if(parts.length!==Number(first.F)||parts.some((p,i)=>Number(p.E)!==i+1||p.F!==first.F))throw new Error('Partes incompletas');
    const value=JSON.parse(gunzipSync(Buffer.from(parts.map(p=>p.G).join(''),'base64')).toString('utf8'));
    const key=JSON.stringify([first.C,first.D]);
    if(!latest.has(key)||Number(latest.get(key).revisao)<Number(first.A))latest.set(key,{colecao:first.C,id:first.D,revisao:Number(first.A),data:first.H,valor:value});
  }catch(e){errors.push({colecao:first.C,id:first.D,revisao:first.A,erro:e.message});}
}
const records=[...latest.values()];
fs.writeFileSync('data/importacao-sc/registros.json',JSON.stringify({sha256:source.sha256,registros:records,erros:errors},null,2));
for(const c of [...new Set(records.map(r=>r.colecao))]) {
 const all=records.filter(r=>r.colecao===c);
 console.log(JSON.stringify({colecao:c,quantidade:all.length,chaves:Object.keys(all[0].valor),estrutura:Object.fromEntries(Object.entries(all[0].valor).map(([k,v])=>[k,Array.isArray(v)?{tipo:'array',quantidade:v.length,chaves:v[0]&&typeof v[0]==='object'?Object.keys(v[0]):[]}:typeof v]))}));
}
console.log(JSON.stringify({versoes:groups.size,transacoesConfirmadas:commits.size,linhasSemCommit:uncommitted,erros:errors.length}));
