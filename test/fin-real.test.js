// Financeiro real: a limpeza dos testes não apaga cadastros; depois de ligado, compras e reembolsos
// viram contas a pagar. Quem paga escolhe o banco (que precisa aceitar a forma) e a linha da DRE; o que
// ficou sem banco ou sem linha aparece em Financeiro › Acertos, para resolver vários de uma vez.
// Os bens vêm do Inventário e o Financeiro só completa os dados de depreciação.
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
const linha = async (codigo) => (await um('select id from fin_contas where codigo = $1', [codigo])).id;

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

test('limpeza tira só lançamentos; o pagamento antigo sem banco fica para Acertos', async () => {
  // Compra paga antes de existir conta bancária no Financeiro (como os pagamentos de 2026 já feitos).
  const it = await itemAprovado('Cabo antigo', 'Manutenção', 'Consumíveis');
  const co = ok(await chamar(P.sup, 'POST', '/api/compras', { item_id: it.id, quem_paga: 'EMPRESA', valor_total: 30, forma_pagamento: 'PIX' }), 201);
  const antigo = ok(await chamar(P.fin, 'POST', `/api/compras/${co.id}/pagamentos`, { valor: 30, forma: 'PIX', comprovante_id: (await anexo(P.fin)).id }), 201);
  Object.assign(ctx, { compraAntiga: co.id, pgAntigo: antigo.id });

  // Cada conta aceita formas de pagamento; o padrão vem do tipo (caixa: dinheiro).
  ctx.bancoA = ok(await chamar(P.adm, 'POST', '/api/fin/contas-bancarias', { nome: 'Banco principal', tipo: 'CORRENTE', abertura_data: '2025-12-31', saldo_inicial: 10000 }), 201).id;
  ctx.bancoB = ok(await chamar(P.adm, 'POST', '/api/fin/contas-bancarias', { nome: 'Caixa da empresa', tipo: 'CAIXA', abertura_data: '2025-12-31', saldo_inicial: 500 }), 201).id;
  let bancos = ok(await chamar(P.adm, 'GET', '/api/fin/contas-bancarias'));
  assert.deepEqual(bancos.find((b) => b.id === ctx.bancoA).formas, ['PIX', 'BOLETO', 'TRANSFERENCIA']);
  const caixa = bancos.find((b) => b.id === ctx.bancoB);
  assert.deepEqual(caixa.formas, ['DINHEIRO']);
  const vazio = await chamar(P.adm, 'PUT', `/api/fin/contas-bancarias/${ctx.bancoB}`, { versao: caixa.versao, formas: [] });
  assert.equal(vazio.status, 400);
  assert.match(vazio.corpo.erro, /ao menos uma forma/);

  const conta = await linha('4.20.08');
  ok(await chamar(P.adm, 'POST', '/api/fin/titulos', { tipo: 'PAGAR', descricao: 'Conta de teste', valor: 99, conta_id: conta, vencimento: '2026-11-30' }), 201);
  const antes = await contarTabelas(db, [...TABELAS_MANTIDAS, 'fin_cfg']);
  assert.ok((await um('select count(*)::int as n from fin_titulos')).n > 0);

  const r = await db.tx((q) => limparLancamentosDeTeste(q));
  for (const t of [...TABELAS_MANTIDAS, 'fin_cfg']) assert.ok(r.depois[t] >= antes[t], `${t} diminuiu`);
  assert.equal((await um('select count(*)::int as n from fin_titulos')).n, 0);
  assert.equal((await um('select count(*)::int as n from fin_contas_bancarias')).n, antes.fin_contas_bancarias);
  bancos = ok(await chamar(P.adm, 'GET', '/api/fin/contas-bancarias'));
  assert.equal(Number(bancos.find((b) => b.id === ctx.bancoA).saldo), 10000);

  await db.tx((q) => ativarPreservando(q, '2026-01-01'));
  await assert.rejects(db.tx((q) => limparLancamentosDeTeste(q)), /já está ligado/);
  const perfil = ok(await chamar(P.fin, 'GET', '/api/fin/perfil'));
  assert.equal(perfil.integracao_ativa, true);
  assert.equal(perfil.inicio, '2026-01-01');

  // Compra de área sem linha escolhida: "a classificar". Pagamento sem banco: não entra no caixa ainda.
  assert.equal(await contaDoTitulo(`compra:${co.id}`), '4.99.01');
  assert.equal((await um('select count(*)::int as n from fin_baixas where chave like $1', [`pagamento:${antigo.id}%`])).n, 0);
  const ac = ok(await chamar(P.fin, 'GET', '/api/fin/acertos'));
  assert.equal(ac.ligado, true);
  assert.ok(ac.sem_banco.some((p) => p.id === antigo.id && p.forma_nome === 'Pix'));
  assert.ok(ac.sem_linha.some((t) => t.alvo === `compra:${co.id}` && t.categoria === 'Consumíveis'));
  assert.ok(ok(await chamar(P.fin, 'GET', '/api/painel')).pendencias.fin_acertos >= 2);
});

test('Acertos: banco e linha da DRE de vários de uma vez; trocar o banco estorna e lança de novo', async () => {
  const marcados = { pagamentos: [ctx.pgAntigo] };
  // Só o Financeiro mexe; o banco precisa aceitar a forma.
  assert.equal((await chamar(P.sup, 'POST', '/api/fin/acertos/banco', { ...marcados, conta_bancaria_id: ctx.bancoA })).status, 403);
  const recusa = await chamar(P.fin, 'POST', '/api/fin/acertos/banco', { ...marcados, conta_bancaria_id: ctx.bancoB });
  assert.equal(recusa.status, 400);
  assert.match(recusa.corpo.erro, /não aceita Pix/);
  ok(await chamar(P.fin, 'POST', '/api/fin/acertos/banco', { ...marcados, conta_bancaria_id: ctx.bancoA }));
  const pg = await um('select data::text as data from pagamentos where id = $1', [ctx.pgAntigo]);
  const baixa = await um('select * from fin_baixas where chave = $1', [`pagamento:${ctx.pgAntigo}`]);
  assert.equal(baixa.conta_bancaria_id, ctx.bancoA);
  assert.equal(Number(baixa.valor), 30);
  assert.equal(String(baixa.data instanceof Date ? baixa.data.toISOString() : baixa.data).slice(0, 10), pg.data);

  // Linha da DRE escolhida em lote; linha que não é despesa, custo ou bem é recusada.
  const alvo = `compra:${ctx.compraAntiga}`;
  assert.equal((await chamar(P.fin, 'POST', '/api/fin/acertos/linha', { itens: [alvo], conta_id: await linha('1.1.01') })).status, 400);
  ok(await chamar(P.fin, 'POST', '/api/fin/acertos/linha', { itens: [alvo], conta_id: await linha('4.23.03') }));
  assert.equal(await contaDoTitulo(alvo), '4.23.03');
  const ac = ok(await chamar(P.fin, 'GET', '/api/fin/acertos'));
  assert.ok(!ac.sem_banco.some((p) => p.id === ctx.pgAntigo));
  assert.ok(!ac.sem_linha.some((t) => t.alvo === alvo));

  // Banco corrigido depois: a baixa anterior é estornada e outra é lançada no banco novo.
  await db.query('update pagamentos set conta_bancaria_id = $2 where id = $1', [ctx.pgAntigo, ctx.bancoB]);
  ok(await chamar(P.fin, 'POST', '/api/fin/acertos/tentar', {}));
  assert.ok((await um('select estornada_em from fin_baixas where id = $1', [baixa.id])).estornada_em);
  const nova = await um('select * from fin_baixas where chave = $1', [`pagamento:${ctx.pgAntigo}:2`]);
  assert.equal(nova.conta_bancaria_id, ctx.bancoB);
  assert.equal((await um("select count(*)::int as n from fin_sync_pendentes where erro <> ''")).n, 0);
});

test('compra nova: quem paga escolhe o banco (que aceita a forma) e a linha da DRE', async () => {
  const it = await itemAprovado('Fita isolante real', 'Manutenção', 'Consumíveis');
  const co = ok(await chamar(P.sup, 'POST', '/api/compras', { item_id: it.id, quem_paga: 'EMPRESA', valor_total: 40, forma_pagamento: 'PIX' }), 201);
  assert.equal(Number((await um('select valor from fin_titulos where chave = $1', [`compra:${co.id}`])).valor), 40);
  assert.equal(await contaDoTitulo(`compra:${co.id}`), '4.99.01');

  // O formulário de pagamento recebe os bancos (com as formas de cada um) e as linhas da DRE.
  const opcoes = ok(await chamar(P.fin, 'GET', '/api/financeiro/contas-pagamento'));
  assert.equal(opcoes.ligado, true);
  assert.equal(opcoes.exige_banco, true);
  assert.equal(opcoes.exige_linha, true);
  assert.ok(opcoes.contas.find((b) => b.id === ctx.bancoA).formas.includes('PIX'));
  assert.ok(opcoes.linhas_dre.some((k) => k.codigo === '4.23.03') && opcoes.linhas_dre.some((k) => k.codigo.startsWith('1.50.')));
  assert.ok(!opcoes.linhas_dre.some((k) => k.codigo === '4.99.01'));
  assert.equal(opcoes.linha_projeto_id, await linha('4.10.01'));

  const pagar = async (dados) => chamar(P.fin, 'POST', `/api/compras/${co.id}/pagamentos`, { valor: 40, forma: 'PIX', comprovante_id: (await anexo(P.fin)).id, ...dados });
  const semBanco = await pagar({ linha_dre_id: await linha('4.23.03') });
  assert.equal(semBanco.status, 400);
  assert.match(semBanco.corpo.erro, /Escolha o banco/);
  const naoAceita = await pagar({ conta_bancaria_id: ctx.bancoB, linha_dre_id: await linha('4.23.03') });
  assert.equal(naoAceita.status, 400);
  assert.match(naoAceita.corpo.erro, /Caixa da empresa não aceita Pix/);
  const semLinha = await pagar({ conta_bancaria_id: ctx.bancoA });
  assert.equal(semLinha.status, 400);
  assert.match(semLinha.corpo.erro, /linha da DRE/);
  assert.equal((await um('select count(*)::int as n from pagamentos where compra_id = $1', [co.id])).n, 0);

  const pg = ok(await pagar({ conta_bancaria_id: ctx.bancoA, linha_dre_id: await linha('4.23.03') }), 201);
  assert.equal(await contaDoTitulo(`compra:${co.id}`), '4.23.03');
  const baixa = await um('select * from fin_baixas where chave = $1', [`pagamento:${pg.id}`]);
  assert.equal(baixa.conta_bancaria_id, ctx.bancoA);
  assert.equal(Number(baixa.valor), 40);
  assert.equal(Number((await um('select coalesce(sum(valor), 0) as v from fin_movimentos where baixa_id = $1', [baixa.id])).v), -40);

  // Anular devolve o dinheiro ao caixa (estorno), sem apagar nada; depois paga de novo.
  ok(await chamar(P.fin, 'POST', `/api/pagamentos/${pg.id}/anular`, { motivo: 'Pago em duplicidade no banco', versao: pg.versao }));
  assert.ok((await um('select estornada_em from fin_baixas where id = $1', [baixa.id])).estornada_em);
  const pg2 = ok(await pagar({ conta_bancaria_id: ctx.bancoA, linha_dre_id: await linha('4.23.03') }), 201);
  assert.equal((await um('select conta_bancaria_id from fin_baixas where chave = $1', [`pagamento:${pg2.id}`])).conta_bancaria_id, ctx.bancoA);

  // Devolução do fornecedor depois de pago: entra dinheiro no caixa.
  ok(await chamar(P.sup, 'POST', `/api/compras/${co.id}/devolucoes`, { valor: 10, motivo: 'Uma unidade com defeito', data: '2026-12-01' }), 201);
  const entrada = await um('select coalesce(sum(valor), 0) as v from fin_movimentos where chave like $1', [`devolucao-compra:${co.id}:%`]);
  assert.equal(Number(entrada.v), 10);
  assert.equal((await um("select count(*)::int as n from fin_sync_pendentes where erro <> ''")).n, 0);
});

test('reembolso do ADM de projeto: vem em Custos de projetos e o ADM registra o pagamento dele', async () => {
  const centros = ok(await chamar(P.adm, 'GET', '/api/centros'));
  const projeto = centros.find((c) => c.codigo === 'PRJ-101');
  const doc = await anexo(P.adm);
  const r = ok(await chamar(P.adm, 'POST', '/api/reembolsos', {
    centro_id: projeto.id, despesas: [{ data: '2026-11-20', descricao: 'Uber até o cliente', categoria: 'Transporte', valor: 25, documento_id: doc.id }],
  }), 201);
  assert.equal((await chamar(P.adm, 'POST', `/api/reembolsos/${r.id}/decisao`, { resultado: 'APROVADO', versao: r.versao })).status, 403);
  ok(await chamar(P.gerente, 'POST', `/api/reembolsos/${r.id}/decisao`, { resultado: 'APROVADO', versao: r.versao }));
  const d = await um('select id from reembolso_despesas where reembolso_id = $1', [r.id]);
  // Uma conta por despesa; projeto já vem em Custos de projetos.
  assert.equal(await contaDoTitulo(`reembolso:${r.id}:d${d.id}`), '4.10.01');
  const atual = ok(await chamar(P.adm, 'GET', `/api/reembolsos/${r.id}`));
  assert.equal((await chamar(P.adm, 'POST', `/api/reembolsos/${r.id}/correcao`, { tipo: 'OUTRO', motivo: 'teste', versao: atual.versao })).status, 403);
  const base = { forma: 'PIX', conta_bancaria_id: ctx.bancoA, versao: atual.versao };
  const semLinha = await chamar(P.adm, 'POST', `/api/reembolsos/${r.id}/pagamentos`, { ...base, comprovante_id: (await anexo(P.adm)).id });
  assert.equal(semLinha.status, 400);
  assert.match(semLinha.corpo.erro, /Uber até o cliente/);
  const pg = ok(await chamar(P.adm, 'POST', `/api/reembolsos/${r.id}/pagamentos`, {
    ...base, comprovante_id: (await anexo(P.adm)).id, linhas: { [d.id]: await linha('4.10.01') },
  }), 201);
  assert.equal(Number((await um('select valor from fin_baixas where chave = $1', [`pagamento:${pg.id}`])).valor), 25);
  assert.equal((await um('select estado from reembolsos where id = $1', [r.id])).estado, 'PAGO');
});

test('reembolso de área: uma conta por despesa, linhas em lote no Acertos ou uma por despesa ao pagar', async () => {
  const centros = ok(await chamar(P.adm, 'GET', '/api/centros'));
  const area = centros.find((c) => c.nome === 'Manutenção');
  const r = ok(await chamar(P.adm, 'POST', '/api/reembolsos', {
    centro_id: area.id, despesas: [
      { data: '2026-11-21', descricao: 'Almoço da equipe', categoria: 'Alimentação', valor: 60, documento_id: (await anexo(P.adm)).id },
      { data: '2026-11-21', descricao: 'Táxi para a obra', categoria: 'Transporte', valor: 15, documento_id: (await anexo(P.adm)).id }],
  }), 201);
  ok(await chamar(P.gerente, 'POST', `/api/reembolsos/${r.id}/decisao`, { resultado: 'APROVADO', versao: r.versao }));
  const [d1, d2] = (await db.query('select id from reembolso_despesas where reembolso_id = $1 order by id', [r.id])).rows.map((x) => x.id);
  const chave = (d) => `reembolso:${r.id}:d${d}`;
  assert.equal(await contaDoTitulo(chave(d1)), '4.99.01');
  assert.equal(await contaDoTitulo(chave(d2)), '4.99.01');
  assert.match((await um('select descricao from fin_titulos where chave = $1', [chave(d2)])).descricao, /Táxi para a obra/);

  const ac = ok(await chamar(P.fin, 'GET', '/api/fin/acertos'));
  const alvos = ac.sem_linha.filter((t) => t.link === `reembolsos?id=${r.id}`).map((t) => t.alvo).sort();
  assert.deepEqual(alvos, [`despesa:${d1}`, `despesa:${d2}`].sort());
  ok(await chamar(P.fin, 'POST', '/api/fin/acertos/linha', { itens: alvos, conta_id: await linha('4.20.08') }));
  assert.equal(await contaDoTitulo(chave(d1)), '4.20.08');
  assert.equal(await contaDoTitulo(chave(d2)), '4.20.08');

  // Ao pagar, quem paga pode trocar a linha de uma despesa só.
  const atual = ok(await chamar(P.fin, 'GET', `/api/reembolsos/${r.id}`));
  const pg = ok(await chamar(P.fin, 'POST', `/api/reembolsos/${r.id}/pagamentos`, {
    forma: 'PIX', conta_bancaria_id: ctx.bancoA, versao: atual.versao, comprovante_id: (await anexo(P.fin)).id,
    linhas: { [d1]: await linha('4.20.08'), [d2]: await linha('4.23.03') },
  }), 201);
  assert.equal(await contaDoTitulo(chave(d2)), '4.23.03');
  assert.equal(Number((await um('select valor from fin_baixas where chave = $1', [`pagamento:${pg.id}`])).valor), 75);
});

test('bens vêm do Inventário: o Financeiro completa a depreciação e liga os bens antigos', async () => {
  const lista = ok(await chamar(P.fin, 'GET', '/api/fin/ativos/inventario'));
  const cadeira = lista.find((b) => b.nome === 'Cadeira de escritório');
  assert.ok(cadeira, 'itens Ativo / Bem permanente aparecem');
  assert.ok(lista.some((b) => b.nome === 'Drone de inspeção'), 'equipamentos de manutenção aparecem');
  assert.ok(!lista.some((b) => b.nome === 'Cabo de Rede CAT6'), 'material de consumo não aparece');
  assert.equal(cadeira.ativo_id, null);

  const dados = {
    origem_aquisicao: 'ABERTURA', data_aquisicao: '2025-06-01', mes_inicio: '2025-07', valor_aquisicao: 450, valor_residual: 0, vida_util_meses: 60,
    conta_ativo_id: await linha('1.50.03'), conta_despesa_id: await linha('4.8.01'), conta_acumulada_id: await linha('1.5.09'),
  };
  const a = ok(await chamar(P.fin, 'POST', '/api/fin/ativos', { ...dados, estoque_item_id: cadeira.id }), 201);
  assert.match(a.nome, /Cadeira de escritório/);
  assert.equal((await chamar(P.fin, 'POST', '/api/fin/ativos', { ...dados, estoque_item_id: cadeira.id })).status, 409);
  const cabo = (await um("select id from estoque_itens where nome = 'Cabo de Rede CAT6' limit 1")).id;
  assert.equal((await chamar(P.fin, 'POST', '/api/fin/ativos', { ...dados, estoque_item_id: cabo })).status, 400);
  assert.equal(ok(await chamar(P.fin, 'GET', '/api/fin/ativos/inventario')).find((b) => b.id === cadeira.id).ativo_id, a.id);

  // Bem cadastrado só no Financeiro (antes da regra) continua guardado e é ligado a um item.
  const antigo = ok(await chamar(P.fin, 'POST', '/api/fin/ativos', { ...dados, nome: 'Drone antigo' }), 201);
  const drone = lista.find((b) => b.nome === 'Drone de inspeção');
  ok(await chamar(P.fin, 'POST', `/api/fin/ativos/${antigo.id}/ligar`, { estoque_item_id: drone.id }));
  assert.equal((await chamar(P.fin, 'POST', `/api/fin/ativos/${antigo.id}/ligar`, { estoque_item_id: drone.id })).status, 400);
  assert.equal((await um('select estoque_item_id from fin_ativos where id = $1', [antigo.id])).estoque_item_id, drone.id);
});

test('quem não é do Financeiro não abre o módulo', async () => {
  for (const quem of [P.sup, P.sol, P.gerente]) {
    assert.equal((await chamar(quem, 'GET', '/api/fin/titulos')).status, 403, quem);
    assert.equal((await chamar(quem, 'GET', '/api/fin/acertos')).status, 403, quem);
    assert.equal((await chamar(quem, 'GET', '/api/financeiro/contas-pagamento')).status, 403, quem);
  }
  assert.equal((await chamar(P.fin, 'GET', '/api/fin/titulos')).status, 200);
});
