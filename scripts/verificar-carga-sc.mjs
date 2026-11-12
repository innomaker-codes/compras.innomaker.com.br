// Verificação integral em PostgreSQL embutido, em memória. Não lê .env nem toca no banco local/servidor.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { importarSC } from '../src/db/importar-sc.js';
import { conferirSC } from '../src/db/conferir-sc.js';
const pacote=JSON.parse(fs.readFileSync(process.argv[2]||'data/importacao-sc/pacote-sc.json','utf8'));
const pg=new PGlite();
const db={tx:fn=>pg.transaction(t=>fn({query:(...args)=>t.query(...args)}))};
try {
  await pg.exec('create table schema_migrations(nome text primary key,aplicada_em timestamptz default now())');
  const migrations=new URL('../src/db/migrations/',import.meta.url);
  for(const file of fs.readdirSync(migrations).filter(f=>f.endsWith('.sql')).sort())await pg.exec(fs.readFileSync(new URL(file,migrations),'utf8'));
  const result=await importarSC(db,pacote);
  assert.equal((await conferirSC(db,pacote)).conferido,true);
  const count=async table=>(await pg.query(`select count(*)::int as n from ${table}`)).rows[0].n;
  for(const [table,expected] of Object.entries({pedidos:pacote.colecoes.orders.length,pedido_itens:pacote.colecoes.orders.reduce((n,o)=>n+o.items.length,0),cotacoes:pacote.colecoes.orders.flatMap(o=>o.items).reduce((n,i)=>n+i.quotes.length,0),compras:pacote.colecoes.purchases.length,reembolsos:pacote.colecoes.refunds.length,pagamentos:pacote.colecoes.payments.length,recebimentos:pacote.colecoes.receipts.filter(r=>!r.voided).length}))assert.equal(await count(table),expected,table);
  const sum=values=>Math.round(values.reduce((n,v)=>n+Number(v),0)*100);
  assert.equal(Math.round(Number(result.totais.compras)*100),sum(pacote.colecoes.purchases.map(p=>p.amount)));
  assert.equal(Math.round(Number(result.totais.pagamentos)*100),sum(pacote.colecoes.payments.map(p=>p.amount)));
  assert.equal(Math.round(Number(result.totais.reembolso_despesas)*100),sum(pacote.colecoes.refunds.map(p=>p.amount)));
  assert.equal(await count('fila_emails'),0);
  assert.equal(await count('estoque_movimentos'),0);
  const auditBefore=await count('auditoria');
  assert.equal((await importarSC(db,pacote)).repetida,true);
  assert.equal(await count('auditoria'),auditBefore);
  const missingDates=(await pg.query('select count(*)::int as n from pagamentos where data is null')).rows[0].n;
  assert.equal(missingDates,pacote.colecoes.payments.filter(p=>!p.date).length);
  await pg.exec("begin; set local role compras_app; select set_config('app.usuario_id','1',true), set_config('app.areas','solicitacao,minhas',true)");
  assert.equal((await pg.query('select count(*)::int as n from importacao_registros_sc')).rows[0].n,0);
  await pg.exec('rollback');
  const report={...result,validacao:{contagens:true,totaisEmCentavos:true,reexecucaoSemDuplicacao:true,datasAusentesPreservadas:missingDates,semEmailsOuMovimentosEstoque:true,historicoRestritoAoAdm:true}};
  fs.writeFileSync('data/importacao-sc/verificacao.json',JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
} catch(e){console.error(e.message);process.exitCode=1;} finally{await pg.close();}
