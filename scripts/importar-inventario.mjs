// Aplica a carga do inventário antigo no banco configurado (DATABASE_URL).
// Uso no servidor: docker compose exec -T app node scripts/importar-inventario.mjs - --aplicar < inventario.json
// Roda numa transação; a mesma fonte não é carregada duas vezes.
import fs from 'node:fs';
import { obterBanco } from '../src/db/index.js';
import { migrar } from '../src/db/migrate.js';
import { importarInventario } from '../src/db/importar-inventario.js';

const arquivo = process.argv[2];
if (!arquivo || !process.argv.includes('--aplicar')) {
  console.error('Uso: node scripts/importar-inventario.mjs /caminho/inventario.json --aplicar');
  process.exitCode = 1;
} else {
  let db;
  try {
    const pacote = JSON.parse(fs.readFileSync(arquivo === '-' ? 0 : arquivo, 'utf8'));
    db = await obterBanco();
    await migrar();
    const r = await importarInventario(db, pacote);
    const { lista_apontamentos: lista = [], ...resumo } = r;
    console.log(JSON.stringify(resumo, null, 2));
    if (lista.length) console.log(`\nPara conferir:\n${lista.map((a) => `- ${a.codigo}: ${a.motivo}`).join('\n')}`);
    console.log(r.repetida ? '\nESTA CARGA JÁ TINHA SIDO APLICADA: nada foi gravado de novo.' : '\nINVENTÁRIO IMPORTADO.');
  } catch (e) {
    console.error(`[inventário] ${e.message}`);
    process.exitCode = 1;
  } finally {
    if (db) await db.fechar();
  }
}
