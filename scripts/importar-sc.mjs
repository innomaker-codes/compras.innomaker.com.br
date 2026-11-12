import fs from 'node:fs';
import { obterBanco } from '../src/db/index.js';
import { migrar } from '../src/db/migrate.js';
import { importarSC } from '../src/db/importar-sc.js';
const file=process.argv[2];
if(!file || !process.argv.includes('--aplicar')) {
  console.error('Uso: node scripts/importar-sc.mjs /caminho/pacote-sc.json --aplicar');
  process.exitCode=1;
} else {
  let db;
  try {
    const pacote=JSON.parse(fs.readFileSync(file==='-'?0:file,'utf8'));
    db=await obterBanco();
    await migrar();
    console.log(JSON.stringify(await importarSC(db,pacote),null,2));
  } catch(e){console.error(`[importação] ${e.message}`);process.exitCode=1;}
  finally{if(db)await db.fechar();}
}
