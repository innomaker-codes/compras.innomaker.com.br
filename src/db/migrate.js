// Aplica as migrações em ordem. Pode rodar quantas vezes quiser: só aplica o que falta.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { obterBanco } from './index.js';

const pasta = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

export async function migrar({ silencioso = false } = {}) {
  const db = await obterBanco();
  await db.exec(`create table if not exists schema_migrations (
    nome text primary key,
    aplicada_em timestamptz not null default now()
  )`);
  const feitas = new Set((await db.query('select nome from schema_migrations')).rows.map((r) => r.nome));
  const arquivos = fs.readdirSync(pasta).filter((f) => f.endsWith('.sql')).sort();
  for (const arq of arquivos) {
    if (feitas.has(arq)) continue;
    const sql = fs.readFileSync(path.join(pasta, arq), 'utf8');
    await db.tx(async (q) => {
      await q.exec(sql);
      await q.query('insert into schema_migrations (nome) values ($1)', [arq]);
    });
    if (!silencioso) console.log(`[migração] aplicada ${arq}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  migrar()
    .then(async () => {
      console.log('[migração] banco atualizado.');
      await (await obterBanco()).fechar();
    })
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
