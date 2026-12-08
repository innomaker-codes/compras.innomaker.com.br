// Financeiro real: a limpeza dos testes não apaga cadastros; depois de ligado, compras e reembolsos
// viram contas a pagar e cada pagamento feito em Contas a pagar / Reembolsos entra no caixa, pela conta
// bancária escolhida (ou a da forma de pagamento). Anular, devolver e reclassificar seguem o mesmo caminho.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.AUTH_MODE = 'dev';
process.env.PGLITE_DIR = 'memory://';
process.env.DB_DRIVER = 'pglite';
process.env.ADMIN_EMAILS = 'rebecacarvalho.innomaker@gmail.com';
process.env.ROTINAS = 'off';
process.env.ANEXOS_DIR = './data/anexos-teste';

const { criarServidor } = await import('../src/server.js');
const { semear } = await import('../src/db/seed.js');
const { obterBanco } = await import('../src/db/index.js');
const { limparLancamentosDeTeste, TABELAS_MANTIDAS, contarTabelas } = await import('../src/lib/fin-real.js');
const { ativarPreservando } = await import('../src/lib/fin-virada.js');

let base;
let servidor;
let db;
const P = {
  adm: 'rebecacarvalho.innomaker@gmail.com',
  gerente: 'gerente.teste@innomaker.test',
  diretora: 'diretora.teste@innomaker.test',
  sup: 'suprimentos.teste@innomaker.test',
  fin: 'financeiro.teste@innomaker.test',
  sol: 'solicitante.teste@innomaker.test',
};
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64');
const ctx = {};

before(async () => {
  await semear();
  db = await obterBanco();
  await db.query("update configuracoes set valor = 'false' where chave = 'exigir_nfe_para_pagar'");
  ({ server: servidor } = await criarServidor());
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
});
after(() => new Promise((r) => servidor.close(r)));

async function chamar(email, metodo, url, dados) {
  const headers = { Cookie: `dev_email=${email}`, Accept: 'application/json' };
  if (metodo !== 'GET') {
    headers['Content-Type'] = 'application/json';
    headers['X-Request-Id'] = crypto.randomUUID();
  }
  const r = await fetch(base + url, { method: metodo, headers, body: dados ? JSON.stringify(dados) : undefined });
  const txt = await r.text();
  let corpo;
  try { corpo = JSON.parse(txt); } catch { corpo = txt; }
  return { status: r.status, corpo };
}
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.corpo)); return r.corpo; };
const anexo = async (email, tipo = 'COMPROVANTE') => ok(await chamar(email, 'POST', '/api/documentos', { tipo, nome: `${tipo}.pdf`, conteudo: PDF }), 201);
const um = async (sql, params = []) => (await db.query(sql, params)).rows[0];
const contaDoTitulo = async (chave) => (await um('select k.codigo from fin_titulos t join fin_contas k on k.id = t.conta_id where t.chave = $1', [chave]))?.codigo;

// Pedido até "Aprovado para compra", no centro escolhido.
async function itemAprovado(nome, centroNome, categoria) {
  const centros = ok(await chamar(P.sol, 'GET', '/api/centros'));
  const centro = centros.find((c) => c.nome === centroNome);
  const ped = ok(await chamar(P.sol, 'POST', '/api/pedidos', {
    centro_id: centro.id,
    itens: [{ nome, categoria, unidade: 'un', quantidade: 2, descricao: 'Teste do Financeiro real', data_desejada: '2030-02-01', prioridade: 'MEDIA' }],
  }), 201);
  let it = ped.itens[0];
  ok(await chamar(P.gerente, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: it.id, versao: it.versao, resultado: 'APROVADO' }] }));
  const forn = ok(await chamar(P.sup, 'GET', '/api/fornecedores'))[0];
  const c = ok(await chamar(P.sup, 'POST', `/api/itens/${it.id}/cotacoes`, { fornecedor_id: forn.id, unitario: 20, frete: 0 }), 201);
  it = ok(await chamar(P.sup, 'GET', `/api/itens/${it.id}`));
  ok(await chamar(P.sup, 'POST', `/api/itens/${it.id}/enviar-aprovacao`, { cotacao_id: c.id, versao: it.versao }));
  for (const quem of [P.gerente, P.diretora]) {
    it = ok(await chamar(P.sup, 'GET', `/api/itens/${it.id}`));
    ok(await chamar(quem, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: it.id, versao: it.versao, resultado: 'APROVADO' }] }));
  }
  return ok(await chamar(P.sup, 'GET', `/api/itens/${it.id}`));
}

test('limpeza dos testes tira só lançamentos: plano de contas, bancos, cadastros e ajustes ficam', async () => {
  ctx.bancoA = ok(await chamar(P.adm, 'POST', '/api/fin/contas-bancarias', { nome: 'Banco principal', tipo: 'CORRENTE', abertura_data: '2025-12-31', saldo_inicial: 10000 }), 201).id;
  ctx.bancoB = ok(await chamar(P.adm, 'POST', '/api/fin/contas-bancarias', { nome: 'Caixa da empresa', tipo: 'CAIXA', abertura_data: '2025-12-31', saldo_inicial: 500 }), 201).id;
  const conta = (await um("select id from fin_contas where codigo = '4.20.08'")).id;
  ok(await chamar(P.adm, 'POST', '/api/fin/titulos', { tipo: 'PAGAR', descricao: 'Conta de teste', valor: 99, conta_id: conta, vencimento: '2026-11-30' }), 201);
  ok(await chamar(P.adm, 'PUT', '/api/fin/real/formas', { formas: { PIX: ctx.bancoA } }));
  const antes = await contarTabelas(db, [...TABELAS_MANTIDAS, 'fin_cfg']);
  assert.ok((await um('select count(*)::int as n from fin_titulos')).n > 0);

  const r = await db.tx((q) => limparLancamentosDeTeste(q));
  for (const t of [...TABELAS_MANTIDAS, 'fin_cfg']) assert.ok(r.depois[t] >= antes[t], `${t} diminuiu`);
  assert.equal((await um('select count(*)::int as n from fin_titulos')).n, 0);
  assert.equal((await um('select count(*)::int as n from fin_contas_bancarias')).n, antes.fin_contas_bancarias);
  // Saldos iniciais lançados de novo e a conta da forma continua valendo.
  const saldos = ok(await chamar(P.adm, 'GET', '/api/fin/contas-bancarias'));
  assert.equal(Number(saldos.find((b) => b.id === ctx.bancoA).saldo), 10000);
  assert.equal(Number((await um("select valor->>'PIX' as v from fin_cfg where chave = 'conta_por_forma'")).v), ctx.bancoA);

  await db.tx((q) => ativarPreservando(q, '2026-01-01'));
  await assert.rejects(db.tx((q) => limparLancamentosDeTeste(q)), /já está ligado/);
  const real = ok(await chamar(P.adm, 'GET', '/api/fin/real'));
  assert.equal(real.ativo, true);
  assert.equal(real.inicio, '2026-01-01');
});

test('compra de área vira conta a pagar e o pagamento entra no caixa pela conta escolhida', async () => {
  const it = await itemAprovado('Fita isolante real', 'Manutenção', 'Consumíveis');
  const co = ok(await chamar(P.sup, 'POST', '/api/compras', { item_id: it.id, quem_paga: 'EMPRESA', valor_total: 40, forma_pagamento: 'PIX' }), 201);
  ctx.compra = co.id;
  const titulo = await um('select * from fin_titulos where chave = $1', [`compra:${co.id}`]);
  assert.ok(titulo, 'a compra deveria virar conta a pagar na mesma gravação');
  assert.equal(Number(titulo.valor), 40);
  assert.equal(await contaDoTitulo(`compra:${co.id}`), '4.23.03');

  // O formulário de pagamento recebe as contas e a sugestão por forma.
  const opcoes = ok(await chamar(P.fin, 'GET', '/api/financeiro/contas-pagamento'));
  assert.equal(opcoes.ligado, true);
  assert.equal(Number(opcoes.por_forma.PIX), ctx.bancoA);

  // Sem conta escolhida e sem conta para a forma: o pagamento não é gravado.
  const sem = await chamar(P.fin, 'POST', `/api/compras/${co.id}/pagamentos`, { valor: 40, forma: 'TRANSFERENCIA', comprovante_id: (await anexo(P.fin)).id });
  assert.equal(sem.status, 400, JSON.stringify(sem.corpo));
  assert.match(sem.corpo.erro, /conta bancária/i);
  assert.equal((await um('select count(*)::int as n from pagamentos where compra_id = $1', [co.id])).n, 0);

  // Conta escolhida na hora vale mais que a da forma.
  const pg = ok(await chamar(P.fin, 'POST', `/api/compras/${co.id}/pagamentos`, { valor: 40, forma: 'PIX', conta_bancaria_id: ctx.bancoB, comprovante_id: (await anexo(P.fin)).id }), 201);
  const baixa = await um('select * from fin_baixas where chave = $1', [`pagamento:${pg.id}`]);
  assert.equal(baixa.conta_bancaria_id, ctx.bancoB);
  assert.equal(Number(baixa.valor), 40);
  assert.equal(Number((await um("select coalesce(sum(valor), 0) as v from fin_movimentos where baixa_id = $1", [baixa.id])).v), -40);

  // Anular devolve o dinheiro ao caixa (estorno), sem apagar nada.
  ok(await chamar(P.fin, 'POST', `/api/pagamentos/${pg.id}/anular`, { motivo: 'Pago em duplicidade no banco', versao: pg.versao }));
  assert.ok((await um('select estornada_em from fin_baixas where id = $1', [baixa.id])).estornada_em);
  assert.equal(Number((await um('select coalesce(sum(valor), 0) as v from fin_movimentos where conta_bancaria_id = $1 and tipo <> $2', [ctx.bancoB, 'ABERTURA'])).v), 0);

  // Paga de novo pela conta da forma (Pix → Banco principal).
  const pg2 = ok(await chamar(P.fin, 'POST', `/api/compras/${co.id}/pagamentos`, { valor: 40, forma: 'PIX', comprovante_id: (await anexo(P.fin)).id }), 201);
  assert.equal((await um('select conta_bancaria_id from fin_baixas where chave = $1', [`pagamento:${pg2.id}`])).conta_bancaria_id, ctx.bancoA);

  // Devolução do fornecedor depois de pago: entra dinheiro no caixa.
  ok(await chamar(P.sup, 'POST', `/api/compras/${co.id}/devolucoes`, { valor: 10, motivo: 'Uma unidade com defeito', data: '2026-12-01' }), 201);
  const entrada = await um("select coalesce(sum(valor), 0) as v from fin_movimentos where chave like $1", [`devolucao-compra:${co.id}:%`]);
  assert.equal(Number(entrada.v), 10);
  assert.equal((await um("select count(*)::int as n from fin_sync_pendentes where erro <> ''")).n, 0);
});

test('reembolso do ADM: aprovado por outra pessoa, o ADM registra o pagamento dele', async () => {
  const centros = ok(await chamar(P.adm, 'GET', '/api/centros'));
  const projeto = centros.find((c) => c.codigo === 'PRJ-101');
  const doc = await anexo(P.adm);
  const r = ok(await chamar(P.adm, 'POST', '/api/reembolsos', {
    centro_id: projeto.id, despesas: [{ data: '2026-11-20', descricao: 'Uber até o cliente', categoria: 'Transporte', valor: 25, documento_id: doc.id }],
  }), 201);
  assert.equal((await chamar(P.adm, 'POST', `/api/reembolsos/${r.id}/decisao`, { resultado: 'APROVADO', versao: r.versao })).status, 403);
  ok(await chamar(P.gerente, 'POST', `/api/reembolsos/${r.id}/decisao`, { resultado: 'APROVADO', versao: r.versao }));
  // Reembolso de projeto vai para Custos de projetos.
  assert.equal(await contaDoTitulo(`reembolso:${r.id}:projeto`), '4.10.01');
  const atual = ok(await chamar(P.adm, 'GET', `/api/reembolsos/${r.id}`));
  assert.equal((await chamar(P.adm, 'POST', `/api/reembolsos/${r.id}/correcao`, { tipo: 'OUTRO', motivo: 'teste', versao: atual.versao })).status, 403);
  // Pix tem conta configurada: o pagamento vai para o Banco principal sem precisar escolher.
  const pg = ok(await chamar(P.adm, 'POST', `/api/reembolsos/${r.id}/pagamentos`, { forma: 'PIX', comprovante_id: (await anexo(P.adm)).id, versao: atual.versao }), 201);
  assert.equal(Number((await um('select valor from fin_baixas where chave = $1', [`pagamento:${pg.id}`])).valor), 25);
  assert.equal((await um('select estado from reembolsos where id = $1', [r.id])).estado, 'PAGO');
});

test('tabela de categorias: área segue o de-para, sem linha vira "a classificar" e mudar reclassifica', async () => {
  const centros = ok(await chamar(P.adm, 'GET', '/api/centros'));
  const area = centros.find((c) => c.nome === 'Manutenção');
  const doc = await anexo(P.adm);
  const r = ok(await chamar(P.adm, 'POST', '/api/reembolsos', {
    centro_id: area.id, despesas: [{ data: '2026-11-21', descricao: 'Almoço da equipe', categoria: 'Alimentação', valor: 60, documento_id: doc.id }],
  }), 201);
  ok(await chamar(P.gerente, 'POST', `/api/reembolsos/${r.id}/decisao`, { resultado: 'APROVADO', versao: r.versao }));
  const chave = `reembolso:${r.id}:alimentação`;
  assert.equal(await contaDoTitulo(chave), '4.20.08');

  const real = ok(await chamar(P.adm, 'GET', '/api/fin/real'));
  const tabela = Object.fromEntries(real.categorias.map((c) => [c.categoria, c.conta_codigo]));
  ok(await chamar(P.adm, 'PUT', '/api/fin/real/categorias', { categorias: { ...tabela, 'Alimentação': '' } }));
  assert.equal(await contaDoTitulo(chave), '4.99.01');
  const resumo = ok(await chamar(P.adm, 'GET', '/api/fin/real')).resumo.REEMBOLSO;
  assert.equal(resumo.a_classificar, 1);

  ok(await chamar(P.adm, 'PUT', '/api/fin/real/categorias', { categorias: tabela }));
  assert.equal(await contaDoTitulo(chave), '4.20.08');
  // Só o perfil Administrador do Financeiro muda a tabela.
  assert.equal((await chamar(P.fin, 'PUT', '/api/fin/real/categorias', { categorias: tabela })).status, 403);
});

test('quem não é do Financeiro não abre o módulo', async () => {
  for (const quem of [P.sup, P.sol, P.gerente]) {
    assert.equal((await chamar(quem, 'GET', '/api/fin/titulos')).status, 403, quem);
    assert.equal((await chamar(quem, 'GET', '/api/financeiro/contas-pagamento')).status, 403, quem);
  }
  assert.equal((await chamar(P.fin, 'GET', '/api/fin/titulos')).status, 200);
});
