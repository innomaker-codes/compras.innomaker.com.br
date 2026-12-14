import {readFile} from 'node:fs/promises';
import {obterBanco} from '../src/db/index.js';
import {migrar} from '../src/db/migrate.js';
import {importarHorariosRh} from '../src/db/importar-rh-horarios.js';
let db;
try{
  const fonte=JSON.parse(await readFile('data/importacao-rh/google-Jornadas_Previstas.json','utf8'));
  const pessoas=JSON.parse(await readFile('data/importacao-rh/funcionarios-preparados.json','utf8')).funcionarios;
  const ajustes=JSON.parse(await readFile('data/importacao-rh/ajustes-horarios.json','utf8'));
  db=await obterBanco();await migrar({silencioso:true});
  console.log(JSON.stringify(await importarHorariosRh(db,{fonte,pessoas,ajustes},{aplicar:process.argv.includes('--aplicar')}),null,2));
}catch(e){console.error(e.message);process.exitCode=1;}finally{if(db)await db.fechar();}
