// Decisão de 14/12/2026: Suprimentos muda a quantidade de uma compra já registrada, até o pagamento.
// Até o valor aprovado vale na hora; acima, espera o Gerente e o Diretor, e o Financeiro só paga depois.
// Roda num banco em memória, sem tocar nos seus dados.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.AUTH_MODE = 'dev';
process.env.DB_DRIVER = 'pglite';
process.env.PGLITE_DIR = 'memory://';
process.env.ADMIN_EMAILS = 'rebecacarvalho.innomaker@gmail.com';
process.env.ROTINAS = 'off';
process.env.ANEXOS_DIR = './data/anexos-teste';

const { criarServidor } = await import('../src/server.js');
const { semear } = await import('../src/db/seed.js');
const { obterBanco } = await import('../src/db/index.js');

const P = {
  adm: 'rebecacarvalho.innomaker@gmail.com', gerente: 'gerente.teste@innomaker.test', diretora: 'diretora.teste@innomaker.test',
  func: 'solicitante.teste@innomaker.test', sup: 'suprimentos.teste@innomaker.test', est: 'estoque.teste@innomaker.test',
  fin: 'financeiro.teste@innomaker.test',
};
let server;
let base;

async function chamar(quem, metodo, url, dados) {
  const headers = { Cookie: `dev_email=${quem}`, Accept: 'application/json' };
  if (metodo !== 'GET') Object.assign(headers, { 'Content-Type': 'application/json', 'X-Request-Id': crypto.randomUUID() });
  const r = await fetch(base + url, { method: metodo, headers, body: metodo === 'GET' ? undefined : JSON.stringify(dados || {}) });
  const tipo = r.headers.get('content-type') || '';
  return { status: r.status, corpo: tipo.includes('json') ? await r.json() : await r.text() };
}
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.corpo)); return r.corpo; };
const falha = (r, status, texto) => { assert.equal(r.status, status, JSON.stringify(r.corpo)); if (texto) assert.match(r.corpo.erro, texto); };
const avisos = async (email) => ok(await chamar(email, 'GET', '/api/notificacoes'));
const compraDe = async (id) => ok(await chamar(P.sup, 'GET', '/api/compras?aba=todas')).find((c) => c.id === id);
const mudancasDe = async (email) => ok(await chamar(email, 'GET', '/api/aprovacoes')).mudancas;

before(async () => {
  await semear();
  ({ server } = await criarServidor());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => server.close(r)));

// Pedido aprovado, cotado a R$ 5 a unidade e comprado pela Empresa.
async function novaCompra(nome, quantidade) {
  const centro = ok(await chamar(P.adm, 'GET', '/api/centros')).find((c) => c.nome === 'Manutenção').id;
  const ped = ok(await chamar(P.func, 'POST', '/api/pedidos', { centro_id: centro,
    itens: [{ nome, categoria: 'Consumíveis', unidade: 'un', quantidade, descricao: 'teste', prioridade: 'MEDIA', data_desejada: '2030-02-01' }] }), 201);
  const itemId = ped.itens[0].id;
  const item = async () => ok(await chamar(P.adm, 'GET', `/api/itens/${itemId}`));
  ok(await chamar(P.gerente, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: itemId, versao: (await item()).versao, resultado: 'APROVADO' }] }));
  const forn = ok(await chamar(P.sup, 'GET', '/api/fornecedores'))[0];
  const cot = ok(await chamar(P.sup, 'POST', `/api/itens/${itemId}/cotacoes`, { fornecedor_id: forn.id, unitario: 5, frete: 0 }), 201);
  ok(await chamar(P.sup, 'POST', `/api/itens/${itemId}/enviar-aprovacao`, { cotacao_id: cot.id, justificativa: 'Menor preço', versao: (await item()).versao }));
  for (let volta = 0; volta < 4 && (await item()).estado !== 'APROVADO'; volta++) {
    for (const quem of [P.gerente, P.diretora]) {
      const x = ok(await chamar(quem, 'GET', '/api/aprovacoes')).itens.find((y) => y.id === itemId);
      if (x) ok(await chamar(quem, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: x.id, versao: x.versao, resultado: 'APROVADO' }] }));
    }
  }
  assert.equal((await item()).estado, 'APROVADO');
  return ok(await chamar(P.sup, 'POST', '/api/compras', { item_id: itemId, quem_paga: 'EMPRESA', valor_total: 5 * quantidade, forma_pagamento: 'PIX' }), 201);
}

test('Mudar quantidade: até o aprovado vale na hora; acima, Gerente e Diretor aprovam e o Financeiro espera', async () => {
  const compra = await novaCompra('Parafuso M6', 4);
  let c = await compraDe(compra.id);
  assert.equal(Number(c.valor_aprovado), 20);

  // Menos unidades, dentro do aprovado: vale na hora, sem aprovação, e o aprovado continua o mesmo.
  falha(await chamar(P.sup, 'POST', `/api/compras/${c.id}/alterar-quantidade`, { quantidade: 3, valor: 15, versao: c.versao }), 400, /Motivo/i);
  const menor = ok(await chamar(P.sup, 'POST', `/api/compras/${c.id}/alterar-quantidade`, { quantidade: 3, valor: 15, motivo: 'Fornecedor só tinha 3', versao: c.versao }));
  assert.equal(menor.aprovacao, false);
  c = await compraDe(compra.id);
  assert.equal(Number(c.quantidade), 3);
  assert.equal(Number(c.valor_total), 15);
  assert.equal(Number(c.valor_aprovado), 20);
  assert.equal(c.alteracao_quantidade, null);
  assert.ok((await avisos(P.func)).some((a) => /quantidade comprada de Parafuso M6 mudou/i.test(a.titulo)));

  // Mais unidades, acima do aprovado: espera aprovação e a compra segue como estava.
  const maior = ok(await chamar(P.sup, 'POST', `/api/compras/${c.id}/alterar-quantidade`, { quantidade: 6, valor: 30, motivo: 'Caixa fechada com 6', versao: c.versao }));
  assert.equal(maior.aprovacao, true);
  c = await compraDe(compra.id);
  assert.equal(Number(c.quantidade), 3);
  assert.equal(Number(c.valor_total), 15);
  assert.equal(c.alteracao_quantidade.estado, 'AGUARDANDO_GESTOR');
  assert.ok((await avisos(P.gerente)).some((a) => /nova quantidade de Parafuso M6 para aprovar/i.test(a.titulo)));
  // Outra mudança enquanto espera: não.
  falha(await chamar(P.sup, 'POST', `/api/compras/${c.id}/alterar-quantidade`, { quantidade: 7, valor: 35, motivo: 'x', versao: c.versao }), 409);
  // O Financeiro não registra o pagamento enquanto espera.
  falha(await chamar(P.fin, 'POST', `/api/compras/${c.id}/pagamentos`, { valor: 15, forma: 'PIX' }), 400, /espera aprovação/);
  // Quem pediu a mudança não decide; o Gerente vê em Aprovações e no número do menu.
  falha(await chamar(P.sup, 'POST', `/api/compras/${c.id}/quantidade-decisao`, { resultado: 'APROVADO', versao: c.versao }), 403);
  let pend = (await mudancasDe(P.gerente)).find((x) => x.id === c.id);
  assert.ok(pend, 'o Gerente vê a mudança');
  assert.equal(pend.etapa, 'Gestor');
  assert.ok(ok(await chamar(P.gerente, 'GET', '/api/painel')).pendencias.aprovacoes >= 1);
  assert.equal((await mudancasDe(P.diretora)).find((x) => x.id === c.id), undefined, 'ainda não é a vez do Diretor');

  // Gerente aprova (alçada 0): vai ao Diretor.
  ok(await chamar(P.gerente, 'POST', `/api/compras/${c.id}/quantidade-decisao`, { resultado: 'APROVADO', versao: pend.versao }));
  c = await compraDe(compra.id);
  assert.equal(c.alteracao_quantidade.estado, 'AGUARDANDO_DIRETOR');
  assert.equal(Number(c.quantidade), 3);
  assert.equal((await mudancasDe(P.gerente)).find((x) => x.id === c.id), undefined);
  pend = (await mudancasDe(P.diretora)).find((x) => x.id === c.id);
  assert.equal(pend.etapa, 'Diretor');
  ok(await chamar(P.diretora, 'POST', `/api/compras/${c.id}/quantidade-decisao`, { resultado: 'APROVADO', motivo: 'Ok', versao: pend.versao }));
  c = await compraDe(compra.id);
  assert.equal(Number(c.quantidade), 6);
  assert.equal(Number(c.valor_total), 30);
  assert.equal(Number(c.valor_aprovado), 30, 'o novo total passa a ser o aprovado');
  assert.equal(c.alteracao_quantidade, null);
  assert.ok((await avisos(P.sup)).some((a) => /nova quantidade de Parafuso M6 aprovada/i.test(a.titulo)));

  // Recusa: precisa de motivo, a compra continua como estava e Suprimentos é avisado.
  ok(await chamar(P.sup, 'POST', `/api/compras/${c.id}/alterar-quantidade`, { quantidade: 8, valor: 40, motivo: 'Mais 2 para estoque', versao: c.versao }));
  pend = (await mudancasDe(P.gerente)).find((x) => x.id === c.id);
  falha(await chamar(P.gerente, 'POST', `/api/compras/${c.id}/quantidade-decisao`, { resultado: 'RECUSADO', versao: pend.versao }), 400);
  ok(await chamar(P.gerente, 'POST', `/api/compras/${c.id}/quantidade-decisao`, { resultado: 'RECUSADO', motivo: 'Não precisa', versao: pend.versao }));
  c = await compraDe(compra.id);
  assert.equal(Number(c.quantidade), 6);
  assert.equal(c.alteracao_quantidade, null);
  assert.ok((await avisos(P.sup)).some((a) => /recusada/i.test(a.titulo)));

  // Nunca abaixo do que já foi aceito.
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64');
  const nota = ok(await chamar(P.sup, 'POST', '/api/documentos', { tipo: 'NFE', nome: 'nota.pdf', conteudo: pdf }), 201);
  ok(await chamar(P.sup, 'POST', `/api/compras/${c.id}/documentos`, { anexos: [nota.id] }));
  ok(await chamar(P.est, 'POST', `/api/compras/${c.id}/recebimentos`, { quantidade: 6, data: '2026-12-14', precisa_inspecao: false }), 201);
  c = await compraDe(compra.id);
  falha(await chamar(P.sup, 'POST', `/api/compras/${c.id}/alterar-quantidade`, { quantidade: 5, valor: 25, motivo: 'x', versao: c.versao }), 400, /aceitos/);

  // Depois do pagamento, o valor não muda mais; só a quantidade, se o valor continuar o mesmo (15/12/2026).
  const db = await obterBanco();
  await db.query('update compras set pago_legado = true where id = $1', [c.id]);
  c = await compraDe(compra.id);
  falha(await chamar(P.sup, 'POST', `/api/compras/${c.id}/alterar-quantidade`, { quantidade: 7, valor: 35, motivo: 'x', versao: c.versao }), 400, /pagamento/);
  ok(await chamar(P.sup, 'POST', `/api/compras/${c.id}/alterar-quantidade`, { quantidade: 7, valor: 30, motivo: 'Eram 7 pelo mesmo valor', versao: c.versao }));
  c = await compraDe(compra.id);
  assert.deepEqual([Number(c.quantidade), Number(c.valor_total)], [7, 30]);
});

test('Mudar quantidade: compra cancelada leva junto a mudança que esperava aprovação', async () => {
  const compra = await novaCompra('Arruela M6', 2);
  let c = await compraDe(compra.id);
  ok(await chamar(P.sup, 'POST', `/api/compras/${c.id}/alterar-quantidade`, { quantidade: 5, valor: 25, motivo: 'Caixa com 5', versao: c.versao }));
  c = await compraDe(compra.id);
  assert.ok(c.alteracao_quantidade);
  ok(await chamar(P.sup, 'POST', `/api/compras/${c.id}/cancelar`, { motivo: 'Fornecedor desistiu', versao: c.versao }));
  c = await compraDe(compra.id);
  assert.equal(c.situacao, 'CANCELADO');
  assert.equal(c.alteracao_quantidade, null);
  assert.equal((await mudancasDe(P.gerente)).find((x) => x.id === c.id), undefined);
});

// Paga por funcionário (decisão de 14/12/2026): o reembolso muda junto enquanto não foi pago; se o valor
// sobe, o reembolso já aprovado volta para aprovação.
test('Mudar quantidade: compra paga por funcionário atualiza o reembolso', async () => {
  const db = await obterBanco();
  const funcId = (await db.query('select id from usuarios where email = $1', [P.func])).rows[0].id;
  const centro = ok(await chamar(P.adm, 'GET', '/api/centros')).find((c) => c.nome === 'Manutenção').id;
  const ped = ok(await chamar(P.func, 'POST', '/api/pedidos', { centro_id: centro,
    itens: [{ nome: 'Fita isolante', categoria: 'Consumíveis', unidade: 'un', quantidade: 4, descricao: 'teste', prioridade: 'MEDIA', data_desejada: '2030-02-01' }] }), 201);
  const itemId = ped.itens[0].id;
  const item = async () => ok(await chamar(P.adm, 'GET', `/api/itens/${itemId}`));
  ok(await chamar(P.gerente, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: itemId, versao: (await item()).versao, resultado: 'APROVADO' }] }));
  const forn = ok(await chamar(P.sup, 'GET', '/api/fornecedores'))[0];
  const cot = ok(await chamar(P.sup, 'POST', `/api/itens/${itemId}/cotacoes`, { fornecedor_id: forn.id, unitario: 5, frete: 0 }), 201);
  ok(await chamar(P.sup, 'POST', `/api/itens/${itemId}/enviar-aprovacao`, { cotacao_id: cot.id, justificativa: 'Menor preço', versao: (await item()).versao }));
  for (let volta = 0; volta < 4 && (await item()).estado !== 'APROVADO'; volta++) {
    for (const quem of [P.gerente, P.diretora]) {
      const x = ok(await chamar(quem, 'GET', '/api/aprovacoes')).itens.find((y) => y.id === itemId);
      if (x) ok(await chamar(quem, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: x.id, versao: x.versao, resultado: 'APROVADO' }] }));
    }
  }
  const compra = ok(await chamar(P.sup, 'POST', '/api/compras', { item_id: itemId, quem_paga: 'FUNCIONARIO', funcionario_id: funcId, valor_total: 20, forma_pagamento: 'CARTAO' }), 201);
  const ree = async () => (await db.query(
    `select r.*, (select sum(valor) from reembolso_despesas d where d.reembolso_id = r.id)::float as total from reembolsos r where r.compra_id = $1`, [compra.id])).rows[0];
  let c = await compraDe(compra.id);
  assert.equal(c.reembolso.estado, 'AGUARDANDO_APROVACAO');

  // Menos unidades: compra e reembolso mudam na hora, e o reembolso segue esperando a aprovação.
  const menor = ok(await chamar(P.sup, 'POST', `/api/compras/${c.id}/alterar-quantidade`, { quantidade: 3, valor: 15, motivo: 'Só vieram 3', versao: c.versao }));
  assert.equal(menor.aprovacao, false);
  assert.equal(menor.reembolso.total, 15);
  c = await compraDe(compra.id);
  assert.equal(Number(c.quantidade), 3);
  assert.equal(Number(c.valor_total), 15);
  let r = await ree();
  assert.equal(r.total, 15);
  assert.equal(r.estado, 'AGUARDANDO_APROVACAO');
  assert.ok((await avisos(P.func)).some((a) => /valor do reembolso mudou/i.test(a.titulo)));

  // O Gerente aprova o reembolso; menos ainda continua aprovado.
  ok(await chamar(P.gerente, 'POST', `/api/reembolsos/${r.id}/decisao`, { resultado: 'APROVADO', versao: r.versao }));
  ok(await chamar(P.sup, 'POST', `/api/compras/${c.id}/alterar-quantidade`, { quantidade: 2, valor: 10, motivo: 'Uma com defeito', versao: (await compraDe(compra.id)).versao }));
  r = await ree();
  assert.equal(r.total, 10);
  assert.equal(r.estado, 'APROVADO');

  // Mais unidades: sobe o valor e o reembolso aprovado volta para aprovação (sem passar pela aprovação da compra).
  const maior = ok(await chamar(P.sup, 'POST', `/api/compras/${c.id}/alterar-quantidade`, { quantidade: 6, valor: 30, motivo: 'Comprou a caixa', versao: (await compraDe(compra.id)).versao }));
  assert.equal(maior.aprovacao, false);
  c = await compraDe(compra.id);
  assert.equal(Number(c.quantidade), 6);
  assert.equal(c.alteracao_quantidade, null);
  r = await ree();
  assert.equal(r.total, 30);
  assert.equal(r.estado, 'AGUARDANDO_APROVACAO');
  assert.ok((await avisos(P.gerente)).some((a) => /reembolso aguardando aprovação/i.test(a.titulo) && /voltou para aprovação/i.test(a.texto)));

  // Depois de pago, não muda mais.
  await db.query(`update reembolsos set estado = 'PAGO' where id = $1`, [r.id]);
  c = await compraDe(compra.id);
  falha(await chamar(P.sup, 'POST', `/api/compras/${c.id}/alterar-quantidade`, { quantidade: 5, valor: 25, motivo: 'x', versao: c.versao }), 400, /já pagou/);
});

// Chegou a mais porque a quantidade da compra estava errada (decisão de 15/12/2026): só Suprimentos corrige,
// na própria chegada, dizendo se o valor mudou. Acima do aprovado, vai para aprovação e o estoque espera.
test('Chegada a mais: quantidade da compra errada é corrigida na chegada, com ou sem mudança de valor', async () => {
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64');
  const comNota = async (compraId) => {
    const nota = ok(await chamar(P.sup, 'POST', '/api/documentos', { tipo: 'NFE', nome: 'nota.pdf', conteudo: pdf }), 201);
    ok(await chamar(P.sup, 'POST', `/api/compras/${compraId}/documentos`, { anexos: [nota.id] }));
  };
  const chegada = (quem, compraId, dados) => chamar(quem, 'POST', `/api/compras/${compraId}/recebimentos`,
    { data: '2026-12-15', precisa_inspecao: false, ...dados });

  // Valor igual: registrou 1, eram 10 pelo mesmo total.
  const a = await novaCompra('Abraçadeira', 1);
  await comNota(a.id);
  falha(await chegada(P.est, a.id, { quantidade: 10, motivo_a_mais: 'QUANTIDADE_ERRADA', valor_mudou: false }), 403, /Só Suprimentos/);
  const r1 = ok(await chegada(P.sup, a.id, { quantidade: 10, motivo_a_mais: 'QUANTIDADE_ERRADA', valor_mudou: false }), 201);
  assert.equal(r1.correcao.aprovacao, false);
  assert.equal(Number(r1.recebimento.a_mais), 0, 'não é bonificação');
  let c = await compraDe(a.id);
  assert.equal(Number(c.quantidade), 10);
  assert.equal(Number(c.valor_total), 5, 'o valor não mudou');
  assert.equal(c.situacao, 'AGUARDANDO_INSPECAO');
  ok(await chamar(P.sup, 'POST', `/api/inspecoes/${r1.inspecao.id}/concluir`, { versao: r1.inspecao.versao, aprovada: 10, classificacao: 'CON', baixa_direta: true }));
  const db = await obterBanco();
  const unit = Number((await db.query('select unitario from estoque_itens where inspecao_id = $1 limit 1', [r1.inspecao.id])).rows[0].unitario);
  assert.equal(unit, 0.5, 'entra no estoque com o valor unitário certo');

  // Valor mudou acima do aprovado: a chegada fica registrada, a mudança vai ao Gerente e ao Diretor e o estoque espera.
  const b = await novaCompra('Conector', 2);
  await comNota(b.id);
  const r2 = ok(await chegada(P.sup, b.id, { quantidade: 6, motivo_a_mais: 'QUANTIDADE_ERRADA', valor_mudou: true, valor: '30,00' }), 201);
  assert.equal(r2.correcao.aprovacao, true);
  c = await compraDe(b.id);
  assert.equal(Number(c.quantidade), 2, 'segue como estava até a decisão');
  assert.equal(c.alteracao_quantidade.quantidade, 6);
  falha(await chamar(P.sup, 'POST', `/api/inspecoes/${r2.inspecao.id}/concluir`, { versao: r2.inspecao.versao, aprovada: 6, classificacao: 'CON', baixa_direta: true }), 409, /espera a decisão/);
  for (const quem of [P.gerente, P.diretora]) {
    const pend = (await mudancasDe(quem)).find((x) => x.id === b.id);
    ok(await chamar(quem, 'POST', `/api/compras/${b.id}/quantidade-decisao`, { resultado: 'APROVADO', motivo: 'Ok', versao: pend.versao }));
  }
  c = await compraDe(b.id);
  assert.deepEqual([Number(c.quantidade), Number(c.valor_total), c.alteracao_quantidade], [6, 30, null]);
  ok(await chamar(P.sup, 'POST', `/api/inspecoes/${r2.inspecao.id}/concluir`, { versao: r2.inspecao.versao, aprovada: 6, classificacao: 'CON', baixa_direta: true }));

  // Já paga: corrige a quantidade se o valor não mudar; mudando o valor, não.
  const d = await novaCompra('Terminal', 1);
  await comNota(d.id);
  await db.query('update compras set pago_legado = true where id = $1', [d.id]);
  falha(await chegada(P.sup, d.id, { quantidade: 3, motivo_a_mais: 'QUANTIDADE_ERRADA', valor_mudou: true, valor: '15,00' }), 400, /pagamento/);
  const r3 = ok(await chegada(P.sup, d.id, { quantidade: 3, motivo_a_mais: 'QUANTIDADE_ERRADA', valor_mudou: false }), 201);
  assert.equal(r3.correcao.aprovacao, false);
  c = await compraDe(d.id);
  assert.deepEqual([Number(c.quantidade), Number(c.valor_total)], [3, 5]);

  // Bonificação continua como antes: explicação obrigatória e o que veio a mais fica registrado.
  const e = await novaCompra('Fusível', 1);
  await comNota(e.id);
  falha(await chegada(P.sup, e.id, { quantidade: 3, motivo_a_mais: 'BONIFICACAO' }), 400, /Explique/);
  const r4 = ok(await chegada(P.sup, e.id, { quantidade: 3, motivo_a_mais: 'BONIFICACAO', observacoes: 'Bonificação do fornecedor' }), 201);
  assert.equal(Number(r4.recebimento.a_mais), 2);
});
