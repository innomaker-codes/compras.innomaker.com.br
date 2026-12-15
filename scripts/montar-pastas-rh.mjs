import fs from 'node:fs/promises';
const pacote=JSON.parse(await fs.readFile('data/importacao-rh/pastas-rh.json','utf8'));
if(pacote.versao!==1||!pacote.pastas?.length)throw Error('Prepare a carga privada das pastas.');
const codigo=await fs.readFile('src/db/importar-rh-pastas.js','utf8');
await fs.writeFile('data/importacao-rh/aplicar-pastas-rh.mjs',codigo+`\nimport {obterBanco} from './src/db/index.js';
const db=await obterBanco();try{console.log(JSON.stringify(await importarPastasRh(db,${JSON.stringify(pacote)},{aplicar:${!process.argv.includes('--conferir')}})));}catch(e){console.error('[Pastas RH] '+e.message);process.exitCode=1;}finally{await db.fechar();}\n`);
console.log(JSON.stringify({funcionarios:pacote.pastas.length,modo:process.argv.includes('--conferir')?'conferir':'aplicar'}));
