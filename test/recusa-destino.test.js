// Recusar com destino (15/12/2026): quem recusa escolhe para onde o item volta (solicitante, Suprimentos ou
// encerrar) e escreve a observação. Suprimentos vê a observação no item em Cotações e no aviso.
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
  sup: 'suprimentos.teste@innomaker.test', gerente: 'gerente.teste@innomaker.test', diretor: 'diretora.teste@innomaker.test' };
let server, base, centro;
async function chamar(quem, metodo, url, dados) {
  const r = await fetch(base + url, { method: metodo, headers: { Cookie: `dev_email=${quem}`, Accept: 'application/json',
    'Content-Type': 'application/json', 'X-Request-Id': crypto.randomUUID() }, body: dados ? JSON.stringify(dados) : undefined });
  return { status: r.status, corpo: await r.json() };
}
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.corpo)); return r.corpo; };
const detalhe = async (id) => ok(await chamar(P.adm, 'GET', `/api/itens/${id}`));
const decidir = async (quem, id, resultado, motivo = '', destino) => {
  const it = await detalhe(id);
  return ok(await chamar(quem, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: id, versao: it.versao, resultado, motivo, destino }] }));
};
const itemNovo = async (nome) => ok(await chamar(P.sol, 'POST', '/api/pedidos', { centro_id: centro,
  itens: [{ nome, categoria: 'Consumíveis', unidade: 'un', quantidade: 1, descricao: 'Teste de recusa', prioridade: 'MEDIA', data_desejada: '2030-02-01' }] }), 201)
  .itens[0].id;
const cotarEEnviar = async (id, unitario) => {
  const fornecedor = ok(await chamar(P.sup, 'GET', '/api/fornecedores'))[0];
  const cot = ok(await chamar(P.sup, 'POST', `/api/itens/${id}/cotacoes`, { fornecedor_id: fornecedor.id, unitario, frete: 0 }), 201);
  ok(await chamar(P.sup, 'POST', `/api/itens/${id}/enviar-aprovacao`, { cotacao_id: cot.id, versao: (await detalhe(id)).versao, justificativa: 'Melhor prazo' }));
};
const avisos = async (email) => (await (await obterBanco()).query(
  'select n.titulo, n.texto from notificacoes n join usuarios u on u.id = n.usuario_id where u.email = $1 order by n.id desc', [email],
)).rows;
const paraCotar = async (id) => ok(await chamar(P.sup, 'GET', '/api/cotacoes?aba=para_cotar')).find((i) => i.id === id);

before(async () => {
  await semear();
  ({ server } = await criarServidor());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  centro = ok(await chamar(P.sol, 'GET', '/api/centros')).find((c) => c.nome === 'Manutenção').id;
});
after(async () => { await new Promise((r) => server.close(r)); await (await obterBanco()).fechar(); });

test('Recusa devolvida para Suprimentos: a observação aparece em Cotações e no aviso, e vale a da última recusa', async () => {
  const id = await itemNovo('Recusa para Suprimentos');
  await decidir(P.gerente, id, 'APROVADO');
  // Item que só está para cotar (sem recusa) não tem observação.
  assert.equal((await paraCotar(id)).devolucao, null);
  await cotarEEnviar(id, 30);
  const obs = 'Busque um fornecedor com entrega em 5 dias';
  await decidir(P.gerente, id, 'ALTERACAO', obs, 'SUPRIMENTOS');
  assert.equal((await detalhe(id)).estado, 'NOVA_COTACAO');
  let item = await paraCotar(id);
  assert.equal(item.devolucao.motivo, obs);
  assert.equal(item.devolucao.etapa, 'COMERCIAL_GERENTE');
  assert.ok(item.devolucao.quem);
  const aviso = (await avisos(P.sup)).find((a) => /recusados e devolvidos para nova cotação/.test(a.titulo));
  assert.ok(aviso, 'Suprimentos recebe o aviso da devolução');
  assert.match(aviso.texto, new RegExp(`Recusa para Suprimentos \\(${obs}\\)`));
  // Nova cotação, aprovada pelo Gerente e recusada pelo Diretor: vale a observação do Diretor.
  await cotarEEnviar(id, 28);
  assert.equal(await paraCotar(id), undefined);
  await decidir(P.gerente, id, 'APROVADO');
  await decidir(P.diretor, id, 'ALTERACAO', 'Prazo ainda longo', 'SUPRIMENTOS');
  item = await paraCotar(id);
  assert.deepEqual([item.devolucao.motivo, item.devolucao.etapa], ['Prazo ainda longo', 'COMERCIAL_DIRETOR']);
  assert.ok((await detalhe(id)).decisoes.some((d) => d.etapa === 'COMERCIAL_DIRETOR' && d.resultado === 'ALTERACAO' && d.destino === 'SUPRIMENTOS'));
});

test('Recusa devolvida ao solicitante leva a observação; na necessidade sempre volta ao solicitante; encerrar recusa de vez', async () => {
  const id = await itemNovo('Recusa para o solicitante');
  await decidir(P.gerente, id, 'APROVADO');
  await cotarEEnviar(id, 30);
  await decidir(P.gerente, id, 'ALTERACAO', 'Confirme a medida', 'SOLICITANTE');
  assert.equal((await detalhe(id)).estado, 'CORRECAO_SOLICITACAO');
  assert.equal(await paraCotar(id), undefined);
  const pedido = ok(await chamar(P.sol, 'GET', `/api/pedidos/${(await detalhe(id)).pedido_id}`));
  assert.equal(pedido.itens.find((i) => i.id === id).alteracao.motivo, 'Confirme a medida');
  assert.ok((await avisos(P.sol)).some((a) => /devolvidos para correção/.test(a.titulo) && a.texto.includes('(Confirme a medida)')));

  // Na necessidade, mesmo pedindo Suprimentos, o item volta para quem pediu.
  const nec = await itemNovo('Recusa na necessidade');
  await decidir(P.gerente, nec, 'ALTERACAO', 'Explique o uso', 'SUPRIMENTOS');
  assert.equal((await detalhe(nec)).estado, 'CORRECAO_SOLICITACAO');

  // Encerrar: recusa definitiva, com a observação para o solicitante.
  const fim = await itemNovo('Recusa definitiva');
  await decidir(P.gerente, fim, 'RECUSADO', 'Não é necessário');
  assert.equal((await detalhe(fim)).estado, 'RECUSADO');
  assert.ok((await avisos(P.sol)).some((a) => /itens recusados/i.test(a.titulo) && a.texto.includes('(Não é necessário)')));
  // A observação é obrigatória para recusar.
  const sem = await itemNovo('Recusa sem observação');
  const it = await detalhe(sem);
  assert.equal((await chamar(P.gerente, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: sem, versao: it.versao, resultado: 'ALTERACAO', motivo: '', destino: 'SOLICITANTE' }] })).status, 400);
});
