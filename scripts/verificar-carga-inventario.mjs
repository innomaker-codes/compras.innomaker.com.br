// Ensaio completo em PostgreSQL embutido, em memória: migrações, carga de compras/reembolsos
// (pacote-sc.json, se existir) e carga do inventário. Não toca no banco local nem no servidor.
// Uso: node scripts/verificar-carga-inventario.mjs [data/importacao-inventario/inventario.json] [data/importacao-sc/pacote-sc.json]
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { importarInventario } from '../src/db/importar-inventario.js';

const inv = JSON.parse(fs.readFileSync(process.argv[2] || 'data/importacao-inventario/inventario.json', 'utf8'));
const arqSC = process.argv[3] || 'data/importacao-sc/pacote-sc.json';
const pg = new PGlite({ parsers: { 1700: (v) => Number(v), 1082: (v) => v } });
const db = { tx: (fn) => pg.transaction((t) => fn({ query: (...a) => t.query(...a), exec: (s) => t.exec(s) })) };
try {
  await pg.exec('create table schema_migrations(nome text primary key, aplicada_em timestamptz default now())');
  const pasta = new URL('../src/db/migrations/', import.meta.url);
  for (const f of fs.readdirSync(pasta).filter((x) => x.endsWith('.sql')).sort()) await pg.exec(fs.readFileSync(new URL(f, pasta), 'utf8'));
  if (fs.existsSync(arqSC)) {
    const { importarSC } = await import('../src/db/importar-sc.js');
    const sc = await importarSC(db, JSON.parse(fs.readFileSync(arqSC, 'utf8')));
    console.log(`Compras e reembolsos: ${sc.registros.pedidos} pedidos, ${sc.registros.compras} compras, ${sc.registros.reembolsos} reembolsos.`);
  }
  const r = await importarInventario(db, inv);
  const n = async (sql) => (await pg.query(sql)).rows[0].n;
  const linhasEsperadas = inv.itens.reduce((s, i) => s + (i.manutencao ? i.quantidade : 1), 0);
  assert.equal(r.itens, inv.itens.length, 'itens');
  assert.equal(await n('select count(*)::int as n from estoque_itens'), linhasEsperadas, 'linhas no estoque');
  const somaEsperada = inv.itens.reduce((s, i) => s + i.quantidade, 0);
  assert.equal(Math.round(await n(`select sum(quantidade) as n from estoque_movimentos where tipo = 'ENTRADA'`) * 1000), Math.round(somaEsperada * 1000), 'saldo total');
  assert.equal(await n(`select count(*)::int as n from estoque_itens where codigo_antigo = ''`), 0, 'todos com código antigo');
  assert.equal(await n('select count(*)::int as n from fila_emails'), 0, 'nenhum e-mail');
  const repetida = await importarInventario(db, inv);
  assert.equal(repetida.repetida, true, 'reexecução');
  assert.equal(await n('select count(*)::int as n from estoque_itens'), linhasEsperadas, 'sem duplicar');
  const porClasse = (await pg.query('select prefixo, count(*)::int as n from estoque_itens group by 1 order by 1')).rows;
  const porLocal = (await pg.query('select l.nome, count(*)::int as n from estoque_itens e join locais l on l.id = e.local_id group by 1 order by 2 desc')).rows;
  const comCentro = await n('select count(*)::int as n from estoque_itens where centro_id is not null');
  console.log(JSON.stringify({
    itens: r.itens, linhas: r.linhas, locais_criados: r.locaisCriados, com_projeto: comCentro,
    emprestaveis_lava: await n('select count(*)::int as n from estoque_itens where emprestavel_lava'),
    por_classe: Object.fromEntries(porClasse.map((x) => [x.prefixo, x.n])),
    por_local: Object.fromEntries(porLocal.map((x) => [x.nome, x.n])),
    apontamentos: r.apontamentos, reexecucao_sem_duplicar: true,
  }, null, 2));
  console.log('\nENSAIO DO INVENTÁRIO CONFERIDO.');
} catch (e) {
  console.error(e.stack || e.message);
  process.exitCode = 1;
} finally {
  await pg.close();
}
