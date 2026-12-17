// Efeitos em cascata: cancelar a compra cancela o reembolso dela (com estorno a receber se já
// foi pago); cancelar o pedido cancela as compras e os reembolsos. Também cobre o reenvio do
// pedido de aprovação em Cotações (só para quem está na etapa atual, uma vez a cada 24 h).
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

let base;
let servidor;
const P = {
  gerente: 'gerente.teste@innomaker.test',
  diretora: 'diretora.teste@innomaker.test',
  sup: 'suprimentos.teste@innomaker.test',
  fin: 'financeiro.teste@innomaker.test',
  sol: 'solicitante.teste@innomaker.test',
};
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64');

before(async () => {
  await semear();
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
const anexo = async (email, tipo) => ok(await chamar(email, 'POST', '/api/documentos', { tipo, nome: `${tipo}.pdf`, conteudo: PDF }), 201);

// Pedido de área até "Aprovado para compra". Para no meio se "ate" for informado.
async function itemAprovado(nome, ate = 'APROVADO', frete = 0) {
  const centros = ok(await chamar(P.sol, 'GET', '/api/centros'));
  const manut = centros.find((c) => c.nome === 'Manutenção');
  const ped = ok(await chamar(P.sol, 'POST', '/api/pedidos', {
    centro_id: manut.id,
    itens: [{ nome, categoria: 'Consumíveis', unidade: 'un', quantidade: 2, descricao: 'Teste de cascata', data_desejada: '2030-02-01', prioridade: 'MEDIA' }],
  }), 201);
  let it = ped.itens[0];
  ok(await chamar(P.gerente, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: it.id, versao: it.versao, resultado: 'APROVADO' }] }));
  const forn = ok(await chamar(P.sup, 'GET', '/api/fornecedores'))[0];
  const c = ok(await chamar(P.sup, 'POST', `/api/itens/${it.id}/cotacoes`, { fornecedor_id: forn.id, unitario: 20, frete }), 201);
  it = ok(await chamar(P.sup, 'GET', `/api/itens/${it.id}`));
  ok(await chamar(P.sup, 'POST', `/api/itens/${it.id}/enviar-aprovacao`, { cotacao_id: c.id, versao: it.versao }));
  if (ate === 'AGUARDANDO_GESTOR') return { ped, it: ok(await chamar(P.sup, 'GET', `/api/itens/${it.id}`)) };
  for (const quem of [P.gerente, P.diretora]) {
    it = ok(await chamar(P.sup, 'GET', `/api/itens/${it.id}`));
    ok(await chamar(quem, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: it.id, versao: it.versao, resultado: 'APROVADO' }] }));
    if (ate === 'AGUARDANDO_DIRETOR') return { ped, it: ok(await chamar(P.sup, 'GET', `/api/itens/${it.id}`)) };
  }
  return { ped, it: ok(await chamar(P.sup, 'GET', `/api/itens/${it.id}`)) };
}

const comprarPorFuncionario = (itemId) => chamar(P.sup, 'POST', '/api/compras', {
  item_id: itemId, quem_paga: 'FUNCIONARIO', funcionario_id: 7, valor_total: 40, forma_pagamento: 'CARTAO',
});
const reembolsoDa = async (compraId) => ok(await chamar(P.fin, 'GET', '/api/reembolsos?aba=todos')).find((r) => r.compra_id === compraId);

test('cancelar a compra cancela o reembolso ainda não pago', async () => {
  const { it } = await itemAprovado('Luva nitrílica');
  const co = ok(await comprarPorFuncionario(it.id), 201);
  assert.equal((await reembolsoDa(co.id)).estado, 'AGUARDANDO_APROVACAO');
  const ef = ok(await chamar(P.sup, 'GET', `/api/compras/${co.id}/efeitos-cancelamento`)).efeitos;
  assert.ok(ef.some((e) => e.startsWith('Cancela o reembolso')));
  ok(await chamar(P.sup, 'POST', `/api/compras/${co.id}/cancelar`, { motivo: 'Fornecedor sem estoque', versao: co.versao }));
  const r = await reembolsoDa(co.id);
  assert.equal(r.estado, 'CANCELADO');
  assert.equal(r.estorno_pendente, false);
  // O item continua aprovado e pode ser comprado de novo; o novo reembolso é outro.
  const co2 = ok(await comprarPorFuncionario(it.id), 201);
  assert.equal((await reembolsoDa(co2.id)).estado, 'AGUARDANDO_APROVACAO');
});

test('reembolso já pago vira estorno a receber quando a compra é cancelada', async () => {
  const { it } = await itemAprovado('Fita isolante');
  const co = ok(await comprarPorFuncionario(it.id), 201);
  let r = await reembolsoDa(co.id);
  ok(await chamar(P.gerente, 'POST', `/api/reembolsos/${r.id}/decisao`, { resultado: 'APROVADO', versao: r.versao }));
  r = ok(await chamar(P.fin, 'GET', `/api/reembolsos/${r.id}`));
  const comp = await anexo(P.fin, 'COMPROVANTE');
  ok(await chamar(P.fin, 'POST', `/api/reembolsos/${r.id}/pagamentos`, { comprovante_id: comp.id, versao: r.versao }), 201);
  ok(await chamar(P.sup, 'POST', `/api/compras/${co.id}/cancelar`, { motivo: 'Produto errado', versao: co.versao }));
  r = ok(await chamar(P.fin, 'GET', `/api/reembolsos/${r.id}`));
  assert.equal(r.estado, 'CANCELADO');
  assert.equal(r.estorno_pendente, true);
  assert.equal(Number(r.estorno_valor), 40);
  assert.ok(ok(await chamar(P.fin, 'GET', '/api/reembolsos?aba=estornos')).some((x) => x.id === r.id));
  assert.equal(ok(await chamar(P.fin, 'GET', '/api/painel')).pendencias.estornos >= 1, true);
  // Só o Financeiro registra o estorno recebido.
  assert.equal((await chamar(P.sup, 'POST', `/api/reembolsos/${r.id}/estorno`, { versao: r.versao })).status, 403);
  ok(await chamar(P.fin, 'POST', `/api/reembolsos/${r.id}/estorno`, { data: '2030-02-10', versao: r.versao }));
  r = ok(await chamar(P.fin, 'GET', `/api/reembolsos/${r.id}`));
  assert.equal(r.estorno_pendente, false);
  assert.equal(r.estorno_recebido_em.slice(0, 10), '2030-02-10');
});

test('cancelar o pedido cancela as compras e os reembolsos delas', async () => {
  const { ped, it } = await itemAprovado('Abraçadeira');
  const co = ok(await comprarPorFuncionario(it.id), 201);
  const ef = ok(await chamar(P.sup, 'GET', `/api/pedidos/${ped.id}/efeitos-cancelamento`)).efeitos;
  assert.ok(ef.some((e) => e.includes('Cancela a compra')) && ef.some((e) => e.startsWith('Cancela o reembolso')));
  ok(await chamar(P.sup, 'POST', `/api/pedidos/${ped.id}/cancelar`, { motivo: 'Projeto adiado' }));
  const det = ok(await chamar(P.sup, 'GET', `/api/itens/${it.id}`));
  assert.equal(det.estado, 'CANCELADO');
  assert.equal(det.compras[0].situacao, 'CANCELADO');
  assert.equal((await reembolsoDa(co.id)).estado, 'CANCELADO');
});

test('Cotações mostra quem aprova e reenvia só para a etapa atual, uma vez a cada 24 h', async () => {
  const { it } = await itemAprovado('Parafuso m5', 'AGUARDANDO_DIRETOR');
  const lista = ok(await chamar(P.sup, 'GET', '/api/cotacoes?aba=em_aprovacao'));
  const linha = lista.find((x) => x.id === it.id);
  assert.equal(linha.aprovador_papel, 'Diretor');
  assert.equal(linha.aprovador_email, P.diretora);
  assert.ok(linha.aprovador_nome);
  // Só Suprimentos reenvia.
  assert.equal((await chamar(P.sol, 'POST', '/api/itens/reenviar-aprovacao', { item_ids: [it.id] })).status, 403);
  const r = ok(await chamar(P.sup, 'POST', '/api/itens/reenviar-aprovacao', { item_ids: [it.id] }));
  assert.deepEqual(r.enviados.map((e) => e.email), [P.diretora]);
  // Só a Diretora recebe o aviso; o Gerente, que já aprovou, não.
  const avisosDiretora = ok(await chamar(P.diretora, 'GET', '/api/notificacoes'));
  assert.ok(avisosDiretora.some((a) => a.titulo.startsWith('Lembrete')));
  const avisosGerente = ok(await chamar(P.gerente, 'GET', '/api/notificacoes'));
  assert.ok(!avisosGerente.some((a) => a.titulo.startsWith('Lembrete')));
  // Segunda vez no mesmo dia é recusada.
  assert.equal((await chamar(P.sup, 'POST', '/api/itens/reenviar-aprovacao', { item_ids: [it.id] })).status, 429);
  const depois = ok(await chamar(P.sup, 'GET', '/api/cotacoes?aba=em_aprovacao')).find((x) => x.id === it.id);
  assert.ok(depois.ultimo_lembrete);
});

test('ADM cancela item em qualquer etapa, inclusive já comprado (a compra é cancelada junto)', async () => {
  const ADM = 'rebecacarvalho.innomaker@gmail.com';
  const { it } = await itemAprovado('Parafuso sextavado');
  ok(await comprarPorFuncionario(it.id), 201);
  const atual = ok(await chamar(P.sup, 'GET', `/api/itens/${it.id}`));
  // Suprimentos não cancela item já comprado (cancela a compra em Acompanhamento); o ADM sim.
  assert.equal((await chamar(P.sup, 'POST', `/api/itens/${it.id}/cancelar`, { motivo: 'x', versao: atual.versao })).status, 400);
  ok(await chamar(ADM, 'POST', `/api/itens/${it.id}/cancelar`, { motivo: 'Comprado em duplicidade', versao: atual.versao }));
  const det = ok(await chamar(P.sup, 'GET', `/api/itens/${it.id}`));
  assert.equal(det.estado, 'CANCELADO');
  assert.equal(det.compras[0].situacao, 'CANCELADO');
});


test('quem fez o pedido adiciona itens e o Gestor é avisado da adição', async () => {
  const centros = ok(await chamar(P.sol, 'GET', '/api/centros'));
  const manut = centros.find((c) => c.nome === 'Manutenção');
  const item = (nome) => ({ nome, descricao: 'Teste de adição', categoria: 'Consumíveis', unidade: 'un', quantidade: 1, data_desejada: '2030-02-01', prioridade: 'MEDIA' });
  const ped = ok(await chamar(P.sol, 'POST', '/api/pedidos', { centro_id: manut.id, itens: [item('Lixa 120')] }), 201);
  // Outra pessoa não adiciona.
  assert.equal((await chamar(P.sup, 'POST', `/api/pedidos/${ped.id}/itens`, { itens: [item('Lixa 220')] })).status, 403);
  const r = ok(await chamar(P.sol, 'POST', `/api/pedidos/${ped.id}/itens`, { itens: [item('Lixa 220'), item('Lixa 400')] }), 201);
  assert.equal(r.itens.length, 2);
  assert.deepEqual(r.itens.map((i) => i.seq), [2, 3]);
  assert.ok(r.itens.every((i) => i.estado === 'AGUARDANDO_NECESSIDADE'));
  const det = ok(await chamar(P.sol, 'GET', `/api/pedidos/${ped.id}`));
  assert.equal(det.itens.length, 3);
  const hist = ok(await chamar(P.sol, 'GET', `/api/itens/${r.itens[0].id}`));
  assert.ok(hist.decisoes.some((d) => d.etapa === 'ADICAO'));
  const avisos = ok(await chamar(P.gerente, 'GET', '/api/notificacoes'));
  assert.ok(avisos.some((a) => a.titulo === `2 itens foram adicionados ao pedido · ${ped.codigo}`));
  // Pedido cancelado não recebe itens.
  ok(await chamar(P.sup, 'POST', `/api/pedidos/${ped.id}/cancelar`, { motivo: 'Teste' }));
  assert.equal((await chamar(P.sol, 'POST', `/api/pedidos/${ped.id}/itens`, { itens: [item('Lixa 600')] })).status, 400);
});

test('compra da planilha sem quantidade: Suprimentos informa uma vez e a tela deixa de ter "0 de 0"', async () => {
  const { obterBanco } = await import('../src/db/index.js');
  const { it } = await itemAprovado('Fita dupla face');
  const co = ok(await chamar(P.sup, 'POST', '/api/compras', { item_id: it.id, quem_paga: 'EMPRESA', valor_total: 12, forma_pagamento: 'PIX' }), 201);
  // Simula o histórico importado: compra legada sem quantidade.
  const db = await obterBanco();
  await db.query(`update compras set legado_id = 'TESTE-SEM-QTD', quantidade = null where id = $1`, [co.id]);
  const lista = ok(await chamar(P.sup, 'GET', '/api/compras?aba=andamento'));
  const linha = lista.find((x) => x.id === co.id);
  assert.equal(linha.quantidade, null);
  assert.equal(Number(linha.item_quantidade), 2);
  assert.equal((await chamar(P.sol, 'POST', `/api/compras/${co.id}/quantidade`, { quantidade: 2, versao: linha.versao })).status, 403);
  const r = ok(await chamar(P.sup, 'POST', `/api/compras/${co.id}/quantidade`, { quantidade: 2, versao: linha.versao }));
  assert.equal(Number(r.quantidade), 2);
  // Uma quantidade já registrada não muda por aqui.
  assert.equal((await chamar(P.sup, 'POST', `/api/compras/${co.id}/quantidade`, { quantidade: 5, versao: r.versao })).status, 409);
});

test('inspeção com baixa direta: entra e sai do estoque na hora para o centro de custo', async () => {
  const { it } = await itemAprovado('Adesivo vinil');
  const co = ok(await chamar(P.sup, 'POST', '/api/compras', { item_id: it.id, quem_paga: 'EMPRESA', valor_total: 30, forma_pagamento: 'PIX' }), 201);
  ok(await chamar(P.sup, 'POST', `/api/compras/${co.id}/documentos`, { anexos: [(await anexo(P.sup, 'NFE')).id] }));
  ok(await chamar(P.sup, 'POST', `/api/compras/${co.id}/recebimentos`, { quantidade: 2 }), 201);
  const ins = ok(await chamar(P.sup, 'GET', '/api/inspecoes')).find((x) => x.compra_id === co.id);
  // Sem local, só vale com baixa direta.
  assert.equal((await chamar(P.sup, 'POST', `/api/inspecoes/${ins.id}/concluir`, { versao: ins.versao, aprovada: 2, classificacao: 'CON' })).status, 400);
  const r = ok(await chamar(P.sup, 'POST', `/api/inspecoes/${ins.id}/concluir`, { versao: ins.versao, aprovada: 2, classificacao: 'CON', baixa_direta: true }));
  assert.equal(r.baixa_direta, 'Manutenção');
  assert.equal(r.estoque.length, 1);
  const e = ok(await chamar(P.sup, 'GET', `/api/estoque/${r.estoque[0].id}`));
  assert.equal(Number(e.saldo), 0);
  assert.deepEqual(e.movimentos.map((m) => m.tipo).sort(), ['BAIXA', 'ENTRADA']);
  assert.equal(e.movimentos.find((m) => m.tipo === 'BAIXA').centro_nome, 'Manutenção');
  assert.equal(ok(await chamar(P.sup, 'GET', `/api/itens/${it.id}`)).compras[0].situacao, 'ENTREGUE');
});

test('registro da compra Misto e Funcionário com frete de outra pessoa: um reembolso por quem pagou', async () => {
  // Misto: a Empresa paga 30 (com duas notas), o funcionário 7 pagou o frete de 10 com comprovante.
  const { it } = await itemAprovado('Parafuso inox');
  const [nf1, nf2, comp] = [await anexo(P.sup, 'NFE'), await anexo(P.sup, 'NFE'), await anexo(P.sup, 'COMPROVANTE')];
  // Pagamento de funcionário sem comprovante não passa.
  assert.equal((await chamar(P.sup, 'POST', '/api/compras', {
    item_id: it.id, quem_paga: 'EMPRESA', valor_total: 30, forma_pagamento: 'PIX',
    despesas: [{ tipo: 'FRETE', valor: 10, quem_paga: 'FUNCIONARIO', funcionario_id: 7 }],
  })).status, 400);
  const co = ok(await chamar(P.sup, 'POST', '/api/compras', {
    item_id: it.id, quem_paga: 'EMPRESA', valor_total: 30, forma_pagamento: 'PIX', anexos: [nf1.id, nf2.id],
    despesas: [{ tipo: 'FRETE', valor: '10,00', quem_paga: 'FUNCIONARIO', funcionario_id: 7, comprovante_id: comp.id }],
  }), 201);
  assert.equal(Number(co.valor_total), 40);
  const aPagar = ok(await chamar(P.fin, 'GET', '/api/financeiro/compras')).find((x) => x.id === co.id);
  assert.equal(Number(aPagar.total), 30);
  assert.equal(aPagar.documentos.filter((d) => d.tipo === 'NFE').length, 2);
  const res = ok(await chamar(P.fin, 'GET', '/api/reembolsos?aba=todos')).filter((r) => r.compra_id === co.id);
  assert.equal(res.length, 1);
  assert.equal(Number(res[0].total), 10);
  // O Financeiro, no reembolso, vê tudo o que foi anexado à compra.
  const det = ok(await chamar(P.fin, 'GET', `/api/reembolsos/${res[0].id}`));
  assert.deepEqual(det.documentos_compra.map((d) => d.tipo).sort(), ['COMPROVANTE', 'NFE', 'NFE']);

  // Funcionário: o 7 pagou o produto (40) e o 5 pagou o frete (12): dois reembolsos, nada a pagar pela Empresa.
  const { it: it2 } = await itemAprovado('Porca inox', 'APROVADO', 12);
  const [c1, c2] = [await anexo(P.sup, 'COMPROVANTE'), await anexo(P.sup, 'COMPROVANTE')];
  const co2 = ok(await chamar(P.sup, 'POST', '/api/compras', {
    item_id: it2.id, quem_paga: 'FUNCIONARIO', funcionario_id: 7, valor_total: 40, comprovante_id: c1.id, forma_pagamento: 'CARTAO',
    despesas: [{ tipo: 'FRETE', valor: 12, quem_paga: 'FUNCIONARIO', funcionario_id: 5, comprovante_id: c2.id }],
  }), 201);
  assert.equal(Number(co2.valor_total), 52);
  assert.ok(!ok(await chamar(P.fin, 'GET', '/api/financeiro/compras')).some((x) => x.id === co2.id));
  const res2 = ok(await chamar(P.fin, 'GET', '/api/reembolsos?aba=todos')).filter((r) => r.compra_id === co2.id);
  assert.deepEqual(res2.map((r) => [r.favorecido_id, Number(r.total)]).sort(), [[5, 12], [7, 40]]);
  const principal = ok(await chamar(P.fin, 'GET', `/api/reembolsos/${res2.find((r) => r.favorecido_id === 7).id}`));
  assert.equal(principal.despesas[0].documento_id, c1.id);
  // Cancelar a compra cancela os dois reembolsos.
  ok(await chamar(P.sup, 'POST', `/api/compras/${co2.id}/cancelar`, { motivo: 'Teste', versao: co2.versao }));
  const depois = ok(await chamar(P.fin, 'GET', '/api/reembolsos?aba=todos')).filter((r) => r.compra_id === co2.id);
  assert.ok(depois.every((r) => r.estado === 'CANCELADO'));
});

test('Suprimentos corrige quem pagou enquanto o reembolso não foi pago', async () => {
  const pessoas = ok(await chamar(P.sup, 'GET', '/api/usuarios/opcoes'));
  const idDe = (email) => pessoas.find((p) => p.email === email).id;
  const sol = idDe(P.sol);
  const gerente = idDe(P.gerente);
  const est = idDe('estoque.teste@innomaker.test');
  const fin = idDe(P.fin);
  const { it } = await itemAprovado('Abraçadeira de nylon', 'APROVADO', 9);
  const [c1, c2] = [await anexo(P.sup, 'COMPROVANTE'), await anexo(P.sup, 'COMPROVANTE')];
  const co = ok(await chamar(P.sup, 'POST', '/api/compras', {
    item_id: it.id, quem_paga: 'FUNCIONARIO', funcionario_id: est, valor_total: 40, comprovante_id: c1.id, forma_pagamento: 'CARTAO',
    despesas: [{ tipo: 'FRETE', valor: 9, quem_paga: 'FUNCIONARIO', funcionario_id: fin, comprovante_id: c2.id }],
  }), 201);
  const daCompra = async () => ok(await chamar(P.fin, 'GET', '/api/reembolsos?aba=todos')).filter((r) => r.compra_id === co.id);
  const principal = async () => (await daCompra()).find((r) => !r.despesa_extra);
  const linha = async () => ok(await chamar(P.sup, 'GET', '/api/compras?aba=andamento')).find((c) => c.id === co.id);
  let c = await linha();
  assert.equal(c.reembolso.pago, false);
  assert.equal(c.despesas[0].reembolso_pago, false);

  // Só Suprimentos; motivo obrigatório; pessoa diferente da atual.
  assert.equal((await chamar(P.sol, 'POST', `/api/compras/${co.id}/quem-pagou`, { funcionario_id: sol, motivo: 'x' })).status, 403);
  assert.equal((await chamar(P.sup, 'POST', `/api/compras/${co.id}/quem-pagou`, { funcionario_id: sol })).status, 400);
  assert.equal((await chamar(P.sup, 'POST', `/api/compras/${co.id}/quem-pagou`, { funcionario_id: est, motivo: 'x' })).status, 400);

  // Valor da compra: o reembolso passa para quem pediu; a pessoa certa é avisada; fica no histórico.
  const r = ok(await chamar(P.sup, 'POST', `/api/compras/${co.id}/quem-pagou`, { funcionario_id: sol, motivo: 'Quem pagou no cartão foi a solicitante', versao: c.versao }));
  assert.match(r.reembolso, /^REE-/);
  let ree = await principal();
  assert.equal(ree.favorecido_id, sol);
  assert.equal(ree.estado, 'AGUARDANDO_APROVACAO');
  assert.ok(ok(await chamar(P.sol, 'GET', '/api/notificacoes')).some((a) => a.titulo.includes(ree.codigo)));
  const det = ok(await chamar(P.fin, 'GET', `/api/reembolsos/${ree.id}`));
  assert.ok((det.decisoes || []).some((d) => d.resultado === 'FAVORECIDO_CORRIGIDO'));
  c = await linha();
  assert.equal(c.funcionario_id, sol);

  // Despesa à parte (frete): o reembolso dela também muda de pessoa.
  ok(await chamar(P.sup, 'POST', `/api/compras/${co.id}/quem-pagou`, { despesa_id: c.despesas[0].id, funcionario_id: est, motivo: 'O frete também foi pago pelo Estoque' }));
  assert.equal((await daCompra()).find((x) => x.despesa_extra).favorecido_id, est);

  // Aprovado pelo Gerente e corrigido para o próprio Gerente: volta para aprovação.
  ok(await chamar(P.gerente, 'POST', `/api/reembolsos/${ree.id}/decisao`, { resultado: 'APROVADO', versao: ree.versao }));
  assert.equal((await principal()).estado, 'APROVADO');
  ok(await chamar(P.sup, 'POST', `/api/compras/${co.id}/quem-pagou`, { funcionario_id: gerente, motivo: 'Na verdade foi o Gerente' }));
  ree = await principal();
  assert.equal(ree.favorecido_id, gerente);
  assert.equal(ree.estado, 'AGUARDANDO_APROVACAO');

  // Com pagamento registrado pelo Financeiro, não corrige mais.
  ok(await chamar(P.diretora, 'POST', `/api/reembolsos/${ree.id}/decisao`, { resultado: 'APROVADO', versao: ree.versao }));
  ree = ok(await chamar(P.fin, 'GET', `/api/reembolsos/${ree.id}`));
  const comp = await anexo(P.fin, 'COMPROVANTE');
  ok(await chamar(P.fin, 'POST', `/api/reembolsos/${ree.id}/pagamentos`, { comprovante_id: comp.id, versao: ree.versao }), 201);
  assert.equal((await linha()).reembolso.pago, true);
  const bloqueado = await chamar(P.sup, 'POST', `/api/compras/${co.id}/quem-pagou`, { funcionario_id: sol, motivo: 'De novo' });
  assert.equal(bloqueado.status, 409);
  assert.match(bloqueado.corpo.erro, /pagamento registrado/);
});

test('excluir pessoa que aprova exige substituto e passa os centros e as aprovações pendentes para ele', async () => {
  const ADM = 'rebecacarvalho.innomaker@gmail.com';
  const { it } = await itemAprovado('Cola epóxi', 'AGUARDANDO_GESTOR');
  const pessoas = ok(await chamar(ADM, 'GET', '/api/usuarios'));
  const gerente = pessoas.find((u) => u.email === P.gerente);
  const sup = pessoas.find((u) => u.email === P.sup);
  assert.ok(gerente.aprova_em.includes('Manutenção'));
  assert.equal((await chamar(ADM, 'DELETE', `/api/usuarios/${gerente.id}`, { motivo: 'Saiu da empresa' })).status, 400);
  const r = ok(await chamar(ADM, 'DELETE', `/api/usuarios/${gerente.id}`, { motivo: 'Saiu da empresa', substituto_id: sup.id }));
  assert.ok(r.centros_transferidos >= 1);
  const manut = ok(await chamar(ADM, 'GET', '/api/centros')).find((c) => c.nome === 'Manutenção');
  assert.equal(manut.gerente_id, sup.id);
  assert.ok(ok(await chamar(P.sup, 'GET', '/api/aprovacoes')).itens.some((x) => x.id === it.id));
  assert.ok(!ok(await chamar(ADM, 'GET', '/api/usuarios')).some((u) => u.id === gerente.id));
});

