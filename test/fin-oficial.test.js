import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
process.env.AUTH_MODE = 'dev';
process.env.ADMIN_EMAILS = 'rebecacarvalho.innomaker@gmail.com';
process.env.DB_DRIVER = 'pglite';
process.env.PGLITE_DIR = 'memory://';
process.env.ROTINAS = 'off';
const { semear } = await import('../src/db/seed.js');
const { obterBanco } = await import('../src/db/index.js');
const { ativarPreservando, resumoFontes, inicioDoHistorico } = await import('../src/lib/fin-virada.js');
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
  const contabil = (await db.query("insert into fin_contas(codigo,nome,pai_id,tipo,natureza,analitica) select '1.1.01.99','Banco existente',id,'ATIVO','D',true from fin_contas where codigo='1.1.01' returning id")).rows[0].id;
  const banco = (await db.query("insert into fin_contas_bancarias(nome,tipo,conta_contabil_id,abertura_data,saldo_inicial,formas) values('Banco existente','CORRENTE',$1,'2025-12-31',1000,'{PIX}') returning *", [contabil])).rows[0];
  await db.tx((q) => lancarAbertura(q, null, banco, 'v1'));
  // Pago depois do início, com o banco escolhido por quem pagou: entra no caixa. Antes do início: só reduz a dívida.
  await db.query("insert into pagamentos(compra_id,valor,data,forma,comprovante_id,conta_bancaria_id) values($1,40,'2026-01-06','PIX',$2,$3)", [compra, documento, banco.id]);
  await db.query("insert into pagamentos(compra_id,valor,data,forma,comprovante_id) values($1,10,'2025-12-31','PIX',$2)", [compra, documento]);
  // Sem banco: entra na conta a pagar, mas só vai para o caixa depois de escolher o banco em Acertos.
  await db.query("insert into pagamentos(compra_id,valor,data,forma,comprovante_id) values($1,5,'2026-01-07','PIX',$2)", [compra, documento]);
  const reembolso = (await db.query("insert into reembolsos(codigo,centro_id,solicitante_id,favorecido_id,estado) values('REE-VIRADA',$1,$2,$2,'APROVADO') returning id", [centro, usuario])).rows[0].id;
  await db.query("insert into reembolso_despesas(reembolso_id,data,descricao,categoria,valor,documento_id) values($1,'2025-12-15','Despesa existente','Transporte',25,$2)", [reembolso, documento]);
  assert.equal(await inicioDoHistorico(db), '2025-12-15');
  const fontes = await resumoFontes(db);
  // Data inválida: nada é gravado.
  await assert.rejects(db.tx((q) => ativarPreservando(q, '2026-02-30')), /data de início válida/);
  assert.equal((await db.query('select count(*)::int as n from fin_real')).rows[0].n, 0);
  assert.equal((await db.query('select count(*)::int as n from fin_titulos')).rows[0].n, 0);
  assert.deepEqual(await resumoFontes(db), fontes);
  const previa = new Error('prévia');
  await assert.rejects(db.tx(async (q) => { await ativarPreservando(q, '2026-01-01'); throw previa; }), (e) => e === previa);
  assert.equal((await db.query('select count(*)::int as n from fin_titulos')).rows[0].n, 0);
  await db.tx((q) => ativarPreservando(q, '2026-01-01'));
  assert.deepEqual(await resumoFontes(db), fontes);
  const titulos = (await db.query('select chave,valor from fin_titulos order by chave')).rows;
  assert.equal(titulos.length, 2);
  // O pagamento anterior à data de corte reduz a dívida e não vira outra saída no caixa novo.
  assert.equal(Number(titulos.find((t) => t.chave === `compra:${compra}`).valor), 90);
  assert.equal((await db.query('select conta_bancaria_id from fin_baixas')).rows[0].conta_bancaria_id, banco.id);
  assert.equal(Number(titulos.find((t) => t.chave.startsWith(`reembolso:${reembolso}:`)).valor), 25);
  assert.equal((await db.query('select comprovante_legado_id from fin_baixas')).rows[0].comprovante_legado_id, documento);
  const baixas = (await db.query('select count(*)::int as n from fin_baixas')).rows[0].n;
  assert.equal(baixas, 1);
  await db.tx(async (q) => { await enfileirarTudo(q, '2026-01-01'); await sincronizarPendentes({ q }); });
  assert.deepEqual((await db.query('select chave,valor from fin_titulos order by chave')).rows, titulos);
  assert.equal((await db.query('select count(*)::int as n from fin_baixas')).rows[0].n, baixas);
  assert.deepEqual(await resumoFontes(db), fontes);
  await assert.rejects(db.tx((q) => ativarPreservando(q, '2026-01-01')), /já está ligado/);
});

test('Financeiro usa fornecedor de Suprimentos sem duplicar e mantém a origem atualizada', async () => {
  const { criarServidor } = await import('../src/server.js');
  const { server } = await criarServidor();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const chamar = async (metodo, caminho, dados, email = 'rebecacarvalho.innomaker@gmail.com') => {
    const r = await fetch(base + caminho, { method: metodo, headers: { Cookie: `dev_email=${email}`,
      Accept: 'application/json', 'Content-Type': 'application/json', 'X-Request-Id': crypto.randomUUID() }, body: dados ? JSON.stringify(dados) : undefined });
    return { status: r.status, corpo: await r.json() };
  };
  try {
    const db = await obterBanco();
    const fonte = await chamar('POST', '/api/fornecedores', { nome: 'Fornecedor único de Suprimentos' });
    assert.equal(fonte.status, 201, JSON.stringify(fonte.corpo));
    const conta = (await db.query("select id from fin_contas where codigo='4.20.08'")).rows[0].id;
    const titulo = { tipo: 'PAGAR', fornecedor_ref: fonte.corpo.id, descricao: 'Conta direta', valor: 20, conta_id: conta, vencimento: '2026-12-20' };
    for (let i = 0; i < 2; i++) {
      const r = await chamar('POST', '/api/fin/titulos', titulo, i === 0 ? 'financeiro.teste@innomaker.test' : undefined);
      assert.equal(r.status, 201, JSON.stringify(r.corpo));
    }
    const ligados = (await db.query('select id from fin_pessoas where fornecedor_ref=$1', [fonte.corpo.id])).rows;
    assert.equal(ligados.length, 1);
    assert.equal((await db.query('select count(*)::int as n from fin_titulos where fornecedor_id=$1', [ligados[0].id])).rows[0].n, 2);
    const alterado = await chamar('PUT', `/api/fornecedores/${fonte.corpo.id}`, { ...fonte.corpo, nome: 'Nome atualizado na origem', motivo: 'Atualizar contato' });
    assert.equal(alterado.status, 200, JSON.stringify(alterado.corpo));
    const pessoas = await chamar('GET', '/api/fin/pessoas?tipo=FORNECEDOR');
    assert.equal(pessoas.corpo.find((p) => p.id === ligados[0].id).nome, 'Nome atualizado na origem');
    const titulos = await chamar('GET', '/api/fin/titulos');
    assert.ok(titulos.corpo.filter((t) => t.fornecedor_id === ligados[0].id).every((t) => t.favorecido_nome === 'Nome atualizado na origem'));
    assert.equal((await chamar('POST', '/api/fin/pessoas', { tipo: 'FORNECEDOR', nome: 'Nome atualizado na origem' })).status, 409);
    const compat = await chamar('POST', '/api/fin/pessoas', { tipo: 'FORNECEDOR', nome: 'Fornecedor de cliente antigo da API', pix: 'contato@exemplo.test' });
    assert.equal(compat.status, 201, JSON.stringify(compat.corpo));
    assert.ok(compat.corpo.fornecedor_ref);
    assert.equal((await db.query('select count(*)::int as n from fornecedores where id=$1', [compat.corpo.fornecedor_ref])).rows[0].n, 1);
    assert.equal(compat.corpo.pix, 'contato@exemplo.test');
    // O Financeiro não deve aceitar pagamentos novos para um fornecedor desativado na origem.
    await db.query('update fornecedores set ativo=false where id=$1', [fonte.corpo.id]);
    assert.equal((await chamar('POST', '/api/fin/titulos', titulo)).status, 400);
  } finally { await new Promise((r) => server.close(r)); }
});
