import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { gerarSqlCentros, centrosConfigurados } from '../scripts/gerar-centros-sc.mjs';

const config = JSON.parse(fs.readFileSync(new URL('../deploy/importacao/centros-sc.json', import.meta.url), 'utf8'));
const migrationDir = new URL('../src/db/migrations/', import.meta.url);
async function database(fn) {
  const db = new PGlite();
  try {
    await db.exec('create table schema_migrations (nome text primary key, aplicada_em timestamptz default now())');
    for (const file of fs.readdirSync(migrationDir).filter(f=>f.endsWith('.sql')).sort()) {
      await db.exec(fs.readFileSync(new URL(file, migrationDir), 'utf8'));
    }
    await fn(db);
  } finally { await db.close(); }
}

test('numeração oficial, zeros iniciais e aliases sem misturar projetos', () => {
  const all = centrosConfigurados(config);
  assert.equal(all.find(r=>r.nome==='Basal').codigo, 'PRJ-000');
  assert.equal(all.find(r=>r.nome==='LAVA').codigo, 'PRJ-004');
  assert.equal(all.find(r=>r.nome==='Vela F-Boat').codigo, 'PRJ-021');
  assert.equal(all.find(r=>r.nome==='SAILWING-DHITEC').codigo, 'PRJ-024');
  assert.equal(all.find(r=>r.nome==='Bike Innomaker').ativo, false);
  const source=JSON.parse(fs.readFileSync(new URL('../deploy/importacao/centros-sc.json',import.meta.url),'utf8'));
  source.projetos[1].numero='000';
  assert.throws(()=>centrosConfigurados(source), /repetido/);
});

test('carga de centros preserva existentes e reexecução não duplica centros nem auditoria', async () => database(async db => {
  const sql = gerarSqlCentros(config);
  await db.exec(sql);
  assert.equal((await db.query('select count(*)::int as n from centros_custo')).rows[0].n,26);
  const lava=(await db.query("select * from centros_custo where codigo='PRJ-004'")).rows[0];
  await db.query('update centros_custo set ativo=false, versao=7 where id=$1',[lava.id]);
  await db.exec(sql);
  assert.equal((await db.query('select count(*)::int as n from centros_custo')).rows[0].n,26);
  assert.equal((await db.query('select count(*)::int as n from auditoria')).rows[0].n,26);
  const preserved=(await db.query('select * from centros_custo where id=$1',[lava.id])).rows[0];
  assert.equal(preserved.ativo,false);
  assert.equal(preserved.versao,7);
}));

test('conflito de código aborta a carga inteira', async () => database(async db => {
  await db.exec("insert into centros_custo(tipo,numero,codigo,nome) values('PROJETO','004','PRJ-004','Outro projeto')");
  await assert.rejects(db.exec(gerarSqlCentros(config)), /divergente/);
  await db.exec('rollback');
  assert.equal((await db.query('select count(*)::int as n from centros_custo')).rows[0].n,1);
  assert.equal((await db.query('select count(*)::int as n from auditoria')).rows[0].n,0);
}));
