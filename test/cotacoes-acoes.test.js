// Cotações › ⋯ de cada item: Suprimentos pede alteração ou detalhes a quem pediu (o item volta direto para a
// cotação), e só o ADM troca o centro de custo e cancela o item.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
process.env.AUTH_MODE = 'dev';
process.env.DB_DRIVER = 'pglite';
process.env.PGLITE_DIR = 'memory://';
process.env.ADMIN_EMAILS = 'rebecacarvalho.innomaker@gmail.com';
process.env.ROTINAS = 'off';
const { criarServidor } = await import('../src/server.js');
const { semear } = await import('../src/db/seed.js');
const { obterBanco } = await import('../src/db/index.js');
const P = { adm: 'rebecacarvalho.innomaker@gmail.com', sol: 'solicitante.teste@innomaker.test',
  sup: 'suprimentos.teste@innomaker.test', gerente: 'gerente.teste@innomaker.test' };
let server, base, centro, outroCentro;
async function chamar(quem, metodo, url, dados, opId = crypto.randomUUID()) {
  const r = await fetch(base + url, { method: metodo, headers: { Cookie: `dev_email=${quem}`, Accept: 'application/json',
    'Content-Type': 'application/json', 'X-Request-Id': opId }, body: dados ? JSON.stringify(dados) : undefined });
  return { status: r.status, corpo: await r.json() };
}
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.corpo)); return r.corpo; };
const detalhe = async (id) => ok(await chamar(P.adm, 'GET', `/api/itens/${id}`));
// Item aprovado na necessidade: fica em Cotações › Para cotar.
async function itemParaCotar(nome) {
  const ped = ok(await chamar(P.sol, 'POST', '/api/pedidos', { centro_id: centro,
    itens: [{ nome, categoria: 'Consumíveis', unidade: 'un', quantidade: 1, descricao: 'Primeira versão', prioridade: 'MEDIA', data_desejada: '2030-02-01' }] }), 201);
  const id = ped.itens[0].id;
  const it = await detalhe(id);
  ok(await chamar(P.gerente, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: id, versao: it.versao, resultado: 'APROVADO', motivo: '' }] }));
  assert.equal((await detalhe(id)).estado, 'NAO_ENVIADO');
  return { id, pedidoId: ped.id };
}
before(async () => {
  await semear();
  ({ server } = await criarServidor());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const centros = ok(await chamar(P.adm, 'GET', '/api/centros'));
  centro = centros.find((c) => c.nome === 'Manutenção').id;
  outroCentro = centros.find((c) => c.id !== centro && c.ativo && c.tipo === 'AREA').id;
});
after(async () => { await new Promise((r) => server.close(r)); await (await obterBanco()).fechar(); });

test('Suprimentos pede detalhes: vai para quem pediu, que corrige ou responde, e volta direto para a cotação', async () => {
  const { id, pedidoId } = await itemParaCotar('Cabo com detalhe pedido');
  const fornecedor = ok(await chamar(P.sup, 'GET', '/api/fornecedores'))[0];
  const cot = ok(await chamar(P.sup, 'POST', `/api/itens/${id}/cotacoes`, { fornecedor_id: fornecedor.id, unitario: 12, frete: 0 }), 201);
  let it = await detalhe(id);
  // Só Suprimentos (ou ADM) pergunta, e a pergunta é obrigatória.
  assert.equal((await chamar(P.sol, 'POST', `/api/itens/${id}/pedir-detalhes`, { versao: it.versao, motivo: 'Quero perguntar' })).status, 403);
  assert.equal((await chamar(P.sup, 'POST', `/api/itens/${id}/pedir-detalhes`, { versao: it.versao, motivo: '' })).status, 400);
  const pergunta = 'Qual a bitola do cabo? Pode ser outra marca?';
  const devolvido = ok(await chamar(P.sup, 'POST', `/api/itens/${id}/pedir-detalhes`, { versao: it.versao, motivo: pergunta }));
  assert.equal(devolvido.estado, 'CORRECAO_SOLICITACAO');
  // Sai de "Para cotar"; a proposta incluída continua guardada.
  assert.ok(!ok(await chamar(P.sup, 'GET', '/api/cotacoes?aba=para_cotar')).some((x) => x.id === id));
  assert.ok((await detalhe(id)).cotacoes.some((c) => c.id === cot.id && c.ativo));
  // Quem pediu é avisado e vê a pergunta no pedido.
  assert.ok(ok(await chamar(P.sol, 'GET', '/api/notificacoes')).some((a) => a.titulo.includes('Suprimentos pediu alteração ou detalhes') && a.texto.includes(pergunta)));
  const ped = ok(await chamar(P.sol, 'GET', `/api/pedidos/${pedidoId}`));
  const linha = ped.itens.find((x) => x.id === id);
  assert.equal(linha.alteracao.etapa, 'DETALHES_SUPRIMENTOS');
  assert.equal(linha.alteracao.motivo, pergunta);
  // Quem pediu corrige e responde; Suprimentos não responde no lugar dele.
  it = await detalhe(id);
  const corrigido = ok(await chamar(P.sol, 'PUT', `/api/itens/${id}`, { ...it, descricao: 'Cabo 2,5 mm, qualquer marca', quantidade: 3 }));
  assert.equal((await chamar(P.sup, 'POST', `/api/itens/${id}/reenviar`, { versao: corrigido.versao, motivo: 'Respondendo' })).status, 403);
  assert.equal((await chamar(P.sol, 'POST', `/api/itens/${id}/reenviar`, { versao: corrigido.versao, motivo: '' })).status, 400);
  const resposta = ok(await chamar(P.sol, 'POST', `/api/itens/${id}/reenviar`, { versao: corrigido.versao, motivo: '2,5 mm; pode ser outra marca.' }));
  // Volta direto para a cotação, sem passar de novo pelo Gerente.
  assert.equal(resposta.estado, 'NAO_ENVIADO');
  assert.equal(resposta.revisao, it.revisao + 1);
  assert.ok(ok(await chamar(P.sup, 'GET', '/api/cotacoes?aba=para_cotar')).some((x) => x.id === id));
  assert.ok(!ok(await chamar(P.gerente, 'GET', '/api/aprovacoes')).itens.some((x) => x.id === id));
  assert.ok(ok(await chamar(P.sup, 'GET', '/api/notificacoes')).some((a) => a.titulo.includes('respondeu sobre') && a.texto.includes('2,5 mm')));
  const final = await detalhe(id);
  assert.ok(final.decisoes.some((d) => d.etapa === 'DETALHES_SUPRIMENTOS' && d.resultado === 'ALTERACAO' && d.motivo === pergunta));
  assert.ok(final.decisoes.some((d) => d.etapa === 'REENVIO' && d.motivo.includes('2,5 mm')));
  // A pergunta de Suprimentos não aparece entre as decisões de aprovação dele.
  assert.ok(!ok(await chamar(P.sup, 'GET', '/api/aprovacoes')).decididos.some((d) => d.entidade_id === id));
  // Fora da cotação não dá para pedir detalhes.
  const de = await detalhe(id);
  ok(await chamar(P.sup, 'POST', `/api/itens/${id}/pedir-detalhes`, { versao: de.versao, motivo: 'Mais uma pergunta' }));
  const de2 = await detalhe(id);
  assert.equal((await chamar(P.sup, 'POST', `/api/itens/${id}/pedir-detalhes`, { versao: de2.versao, motivo: 'De novo, sem estar em cotação' })).status, 409);
});

test('pedido de alteração do Gerente continua voltando ao início do fluxo', async () => {
  const ped = ok(await chamar(P.sol, 'POST', '/api/pedidos', { centro_id: centro,
    itens: [{ nome: 'Alteração pelo Gerente', categoria: 'Consumíveis', unidade: 'un', quantidade: 1, descricao: 'x', prioridade: 'MEDIA', data_desejada: '2030-02-01' }] }), 201);
  const id = ped.itens[0].id;
  let it = await detalhe(id);
  ok(await chamar(P.gerente, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: id, versao: it.versao, resultado: 'ALTERACAO', motivo: 'Detalhe melhor' }] }));
  it = await detalhe(id);
  const novo = ok(await chamar(P.sol, 'POST', `/api/itens/${id}/reenviar`, { versao: it.versao }));
  assert.equal(novo.estado, 'AGUARDANDO_NECESSIDADE');
});

test('em Cotações, só o ADM troca o centro de custo e cancela o item', async () => {
  const { id } = await itemParaCotar('Troca de centro na cotação');
  let it = await detalhe(id);
  assert.equal((await chamar(P.sup, 'POST', `/api/itens/${id}/centro`, { versao: it.versao, centro_id: outroCentro, motivo: 'Centro errado' })).status, 403);
  const trocado = ok(await chamar(P.adm, 'POST', `/api/itens/${id}/centro`, { versao: it.versao, centro_id: outroCentro, motivo: 'Centro errado no pedido' }));
  assert.equal(trocado.centro_id, outroCentro);
  assert.equal(trocado.estado, 'NAO_ENVIADO');
  assert.ok(ok(await chamar(P.sol, 'GET', '/api/notificacoes')).some((a) => a.titulo.toLowerCase().includes('centro de custo trocado')));
  it = await detalhe(id);
  assert.ok(it.decisoes.some((d) => d.etapa === 'TROCA_CENTRO'));
  const cancelado = ok(await chamar(P.adm, 'POST', `/api/itens/${id}/cancelar`, { versao: it.versao, motivo: 'Não vai mais ser comprado' }));
  assert.equal(cancelado.estado, 'CANCELADO');
  assert.ok(!ok(await chamar(P.sup, 'GET', '/api/cotacoes?aba=para_cotar')).some((x) => x.id === id));
});
