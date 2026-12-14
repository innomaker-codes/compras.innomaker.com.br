import {readFile} from 'node:fs/promises';
import {obterBanco} from '../src/db/index.js';
import {migrar} from '../src/db/migrate.js';
import {importarHistoricoRh} from '../src/db/importar-rh-historico.js';
import {lerCsv} from './inspecionar-csv-rh.mjs';
let db;
try{
  const csv=process.argv[2];if(!csv)throw Error('Informe o CSV 01_Config_Links.');
  const fontes={};for(const aba of ['Solicitacoes','ferias','Ferias_Aprovadas'])fontes[aba]=JSON.parse(await readFile(`data/importacao-rh/google-${aba}.json`,'utf8'));
  const pessoas=JSON.parse(await readFile('data/importacao-rh/funcionarios-preparados.json','utf8')).funcionarios;
  const referencias=lerCsv(await readFile(csv,'utf8')).registros.map(r=>r.slice(0,2));
  db=await obterBanco();await migrar({silencioso:true});
  console.log(JSON.stringify(await importarHistoricoRh(db,{fontes,pessoas,referencias},{aplicar:process.argv.includes('--aplicar')}),null,2));
}catch(e){console.error(e.message);process.exitCode=1;}finally{if(db)await db.fechar();}
