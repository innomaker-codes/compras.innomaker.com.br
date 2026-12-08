import { test, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.AUTH_MODE = 'dev';
process.env.DB_DRIVER = 'pglite';
process.env.PGLITE_DIR = 'memory://';
process.env.ROTINAS = 'off';
const { semear } = await import('../src/db/seed.js');
const { obterBanco } = await import('../src/db/index.js');
const { ativarPreservando, resumoFontes } = await import('../src/lib/fin-virada.js');
const { enfileirarTudo, sincronizarPendentes } = await import('../src/lib/fin-real.js');
const { lancarAbertura } = await import('../src/lib/financeiro.js');
after(async () => (await obterBanco()).fechar());

test('prévia reverte, ativação preserva histórico e comprovantes e reprocessamento não duplica', async () => {
  await semear();
  const db = await obterBanco();
  const usuario = (await db.query('select id from usuarios order by id limit 1')).rows[0].id;
  const centro = (await db.query("select id from centros_custo where tipo='AREA' order by id limit 1")).rows[0].id;
  const pedido = (await db.query("insert into pedidos(codigo,centro_id,origem,solicitante_id) values('PED-VIRADA',$1,'AREA',$2) returning id", [centro, usuario])).rows[0].id;
  const item = (await db.query("insert into pedido_itens(pedido_id,seq,centro_id,tipo,categoria,nome,unidade,quantidade,estado) values($1,1,$2,'AREA','Outros','Compra existente','un',1,'APROVADO') returning id", [pedido, centro])).rows[0].id;
  const compra = (await db.query("insert into compras(item_id,fornecedor_nome,quem_paga,quantidade,valor_total,forma_pagamento,data_compra) values($1,'Fornecedor existente','EMPRESA',1,100,'PIX','2026-01-05') returning id", [item])).rows[0].id;
  const documento = (await db.query("insert into documentos(tipo,nome,mime,tamanho,caminho,sha256,enviado_por) values('COMPROVANTE','original.pdf','application/pdf',10,'original.pdf','assinatura',$1) returning id", [usuario])).rows[0].id;
  await db.query("insert into pagamentos(compra_id,valor,data,forma,comprovante_id) values($1,40,'2026-01-06','PIX',$2)", [compra, documento]);
  await db.query("insert into pagamentos(compra_id,valor,data,forma,comprovante_id) values($1,10,'2025-12-31','PIX',$2)", [compra, documento]);
  const reembolso = (await db.query("insert into reembolsos(codigo,centro_id,solicitante_id,favorecido_id,estado) values('REE-VIRADA',$1,$2,$2,'APROVADO') returning id", [centro, usuario])).rows[0].id;
  await db.query("insert into reembolso_despesas(reembolso_id,data,descricao,categoria,valor,documento_id) values($1,'2025-12-15','Despesa existente','Transporte',25,$2)", [reembolso, documento]);
  const fontes = await resumoFontes(db);
  // Sem conta bancária definida, a ativação falha e a transação inteira é desfeita.
  await assert.rejects(db.tx((q) => ativarPreservando(q, '2026-01-01')), /conta bancária/);
  assert.equal((await db.query('select count(*)::int as n from fin_real')).rows[0].n, 0);
  assert.equal((await db.query('select count(*)::int as n from fin_titulos')).rows[0].n, 0);
  assert.deepEqual(await resumoFontes(db), fontes);
  const contabil = (await db.query("insert into fin_contas(codigo,nome,pai_id,tipo,natureza,analitica) select '1.1.01.99','Banco existente',id,'ATIVO','D',true from fin_contas where codigo='1.1.01' returning id")).rows[0].id;
  const banco = (await db.query("insert into fin_contas_bancarias(nome,tipo,conta_contabil_id,abertura_data,saldo_inicial) values('Banco existente','CORRENTE',$1,'2025-12-31',1000) returning *", [contabil])).rows[0];
  await db.tx(async (q) => {
    await lancarAbertura(q, null, banco, 'v1');
    await q.query("update fin_cfg set valor=$1::jsonb where chave='conta_por_forma'", [JSON.stringify({ PIX: banco.id })]);
  });
  const previa = new Error('prévia');
  await assert.rejects(db.tx(async (q) => { await ativarPreservando(q, '2026-01-01'); throw previa; }), (e) => e === previa);
  assert.equal((await db.query('select count(*)::int as n from fin_titulos')).rows[0].n, 0);
  await db.tx((q) => ativarPreservando(q, '2026-01-01'));
  assert.deepEqual(await resumoFontes(db), fontes);
  const titulos = (await db.query('select chave,valor from fin_titulos order by chave')).rows;
  assert.equal(titulos.length, 2);
  // O pagamento anterior à data de corte reduz a dívida e não vira outra saída no caixa novo.
  assert.equal(Number(titulos.find((t) => t.chave === `compra:${compra}`).valor), 90);
  assert.equal(Number(titulos.find((t) => t.chave.startsWith(`reembolso:${reembolso}:`)).valor), 25);
  assert.equal((await db.query('select comprovante_legado_id from fin_baixas')).rows[0].comprovante_legado_id, documento);
  const baixas = (await db.query('select count(*)::int as n from fin_baixas')).rows[0].n;
  assert.equal(baixas, 1);
  await db.tx(async (q) => { await enfileirarTudo(q, '2026-01-01'); await sincronizarPendentes({ q }); });
  assert.deepEqual((await db.query('select chave,valor from fin_titulos order by chave')).rows, titulos);
  assert.equal((await db.query('select count(*)::int as n from fin_baixas')).rows[0].n, baixas);
  assert.deepEqual(await resumoFontes(db), fontes);
  await assert.rejects(db.tx((q) => ativarPreservando(q, '2026-01-01')), /já está ativa/);
});
