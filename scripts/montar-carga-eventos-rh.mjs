// Prepara somente o calendário fornecido pelo RH, sem incluir saldos ou pedidos.
import fs from 'node:fs';
const [entrada='data/importacao-rh/eventos-fornecidos.json',saida='data/importacao-rh/carga-eventos-rh.mjs']=process.argv.slice(2);
const eventos=JSON.parse(fs.readFileSync(entrada,'utf8'));
if(!Array.isArray(eventos)||!eventos.length)throw Error('Informe uma lista de eventos.');
const importador=fs.readFileSync('src/db/importar-rh-complemento.js','utf8')
 .replace(/^import .*;\r?\n/gm,'').replace(/^export /gm,'');
const texto=`// Carga privada do calendario. Sem --aplicar, apenas confere.
import {createHash} from 'node:crypto';
import {dataISO} from './src/lib/http.js';
import {feriadosDoAno,semearFeriados} from './src/lib/feriados.js';
import {obterBanco} from './src/db/index.js';
${importador}
const eventosFornecidos=${JSON.stringify(eventos)};
const aplicar=process.argv.includes('--aplicar');
const db=await obterBanco();
try {
 const conferir=async(q)=>{
  const registros=[];
  for(const e of eventosFornecidos){
   const origem='rh-eventos:'+hash([normal(e.tipo),normal(e.titulo),e.inicio,e.fim]);
   const encontrados=e.feriado
    ?(await q.query('select id from feriados where data=$1',[e.inicio])).rows
    :(await q.query('select id from rh_eventos where origem_legada=$1 or (usuario_id is null and titulo=$2 and data=$3 and data_fim=$4 and ativo)',[origem,e.titulo,e.inicio,e.fim])).rows;
   registros.push({titulo:e.titulo,inicio:e.inicio,fim:e.fim,tipo:e.tipo,ja_existe:encontrados.length>0});
  }
  return registros;
 };
 const resultado=await db.tx(async q=>{
  const compartilhado={tx:fn=>fn(q)};
  const registros=await conferir(q);
  const resumo=await importarComplementoRh(compartilhado,{creditos:[],eventos:eventosFornecidos},{aplicar});
  const confirmados=aplicar?await conferir(q):registros;
  if(aplicar&&confirmados.some(e=>!e.ja_existe))throw Error('Faltou confirmar um evento; carga desfeita.');
  return {...resumo,ja_existiam:registros.filter(e=>e.ja_existe).length,novos:registros.filter(e=>!e.ja_existe).length,registros:confirmados};
 });
 console.log(JSON.stringify(resultado,null,2));
}catch(e){console.error('[Calendario] '+e.message);process.exitCode=1;}finally{await db.fechar();}
`;
fs.writeFileSync(saida,texto,{mode:0o600});
console.log(`Carga preparada: ${eventos.filter(e=>!e.feriado).length} eventos e ${eventos.filter(e=>e.feriado).length} feriados.`);
