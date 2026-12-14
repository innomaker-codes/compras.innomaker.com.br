// Gera uma carga privada autossuficiente: usa o acesso ao banco já instalado no app.
// Não altera o checkout do servidor e não depende de reconstruir a imagem para importar.
import {readFile,writeFile} from 'node:fs/promises';
import {validarGradesRh} from '../src/db/importar-rh-grades.js';
const pacote=JSON.parse(await readFile('data/importacao-rh/grades-preparadas.json','utf8'));
validarGradesRh(pacote);
const codigo=await readFile('src/db/importar-rh-grades.js','utf8');
const executar=`
import {obterBanco} from './src/db/index.js';
const pacote=${JSON.stringify(pacote)};
const db=await obterBanco();
try { console.log(JSON.stringify(await importarGradesRh(db,pacote,{aplicar:${!process.argv.includes('--diagnosticar')}}),null,2)); }
catch(e){console.error('[Grades RH] '+e.message);process.exitCode=1;}
finally{await db.fechar();}
`;
await writeFile('data/importacao-rh/aplicar-grades.mjs',codigo+'\n'+executar);
console.log(JSON.stringify({funcionarios:pacote.grades.length,modo:process.argv.includes('--diagnosticar')?'conferir':'aplicar',arquivo:'data/importacao-rh/aplicar-grades.mjs'}));
