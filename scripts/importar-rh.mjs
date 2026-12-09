import { readFile } from 'node:fs/promises';
import { obterBanco } from '../src/db/index.js';
import { migrar } from '../src/db/migrate.js';
import { importarRh } from '../src/db/importar-rh.js';
let db;
try {
  const arquivo = process.argv[2];
  if (!arquivo) throw new Error('Uso: node --env-file-if-exists=.env scripts/importar-rh.mjs <carga.json> [--aplicar]');
  const carga = JSON.parse(await readFile(arquivo,'utf8'));
  db = await obterBanco();
  await migrar({silencioso:true});
  console.log(JSON.stringify(await importarRh(db,carga,{aplicar:process.argv.includes('--aplicar')}),null,2));
} catch (e) {
  console.error(`[importação RH] ${e.message}`);
  process.exitCode=1;
} finally { if (db) await db.fechar(); }
