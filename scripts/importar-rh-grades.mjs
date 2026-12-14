import {readFile} from 'node:fs/promises';
import {obterBanco} from '../src/db/index.js';
import {importarGradesRh} from '../src/db/importar-rh-grades.js';
const arquivo=process.argv.find(a=>a.endsWith('.json'))||'data/importacao-rh/grades-preparadas.json';
const pacote=JSON.parse(await readFile(arquivo,'utf8'));
const db=await obterBanco();
try{console.log(JSON.stringify(await importarGradesRh(db,pacote,{aplicar:process.argv.includes('--aplicar')}),null,2));}
catch(e){console.error(`[Grades RH] ${e.message}`);process.exitCode=1;}
finally{await db.fechar();}
