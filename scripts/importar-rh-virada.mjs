// Aplica o pacote da virada do RH (docs/rh.md "Virada da planilha antiga"). Sem --aplicar, só mostra a conferência.
// No servidor: deploy/importacao/importar-rh-virada.sh (faz backup e pede confirmação antes de gravar).
import fs from 'node:fs';
import { obterBanco } from '../src/db/index.js';
import { migrar } from '../src/db/migrate.js';
import { importarViradaRh, textoDaConferencia } from '../src/db/importar-rh-virada.js';

let db;
try {
  const arquivo = process.argv[2];
  if (!arquivo) throw Error('Informe o pacote JSON ou - para ler da entrada padrão.');
  const pacote = JSON.parse(fs.readFileSync(arquivo === '-' ? 0 : arquivo, 'utf8'));
  db = await obterBanco();
  await migrar({ silencioso: true });
  console.log(textoDaConferencia(await importarViradaRh(db, pacote, { aplicar: process.argv.includes('--aplicar') })));
} catch (e) { console.error(`[RH] ${e.message}`); process.exitCode = 1; } finally { if (db) await db.fechar(); }
