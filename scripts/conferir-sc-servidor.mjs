import fs from 'node:fs';
import { obterBanco } from '../src/db/index.js';
import { conferirSC } from '../src/db/conferir-sc.js';
let db;
try {
  const pacote=JSON.parse(fs.readFileSync(process.argv[2]==='-'?0:process.argv[2],'utf8'));
  db=await obterBanco();
  console.log(JSON.stringify(await conferirSC(db,pacote),null,2));
}catch(e){console.error(`[conferência] ${e.message}`);process.exitCode=1;}
finally{if(db)await db.fechar();}
