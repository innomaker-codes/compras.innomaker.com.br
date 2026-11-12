// Canais de compra cadastrados na tela de Fornecedores e usados na cotação.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.AUTH_MODE = 'dev';
process.env.PGLITE_DIR = 'memory://';
process.env.DB_DRIVER = 'pglite';
process.env.ADMIN_EMAILS = 'rebecacarvalho.innomaker@gmail.com';
process.env.ROTINAS = 'off';

const { criarServidor } = await import('../src/server.js');
const { semear } = await import('../src/db/seed.js');

let base;
let servidor;
const SUP = 'suprimentos.teste@innomaker.test';
const SOL = 'solicitante.teste@innomaker.test';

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
  return { status: r.status, corpo: await r.json() };
}
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.corpo)); return r.corpo; };

test('fornecedor mantém o site e lista os canais de compra', async () => {
  const lista = ok(await chamar(SUP, 'GET', '/api/fornecedores'));
  const nautica = lista.find((f) => f.nome === 'Náutica Exemplo');
  assert.ok(nautica.site.startsWith('https://nautica-exemplo.test'));
  assert.deepEqual(nautica.canais.map((c) => c.canal).sort(), ['Site próprio', 'WhatsApp']);
});

test('canais: cadastro junto com o fornecedor, inclusão, duplicado, motivo e desativação', async () => {
  const f = ok(await chamar(SUP, 'POST', '/api/fornecedores', {
    nome: 'Loja dos Testes', site: 'https://lojadostestes.test', canais: [{ canal: 'Mercado Livre', vendedor: 'LOJATESTES', url: 'https://ml.test/lojatestes' }],
  }), 201);
  const c2 = ok(await chamar(SUP, 'POST', `/api/fornecedores/${f.id}/canais`, { canal: 'WhatsApp', vendedor: 'Ana' }), 201);
  // O mesmo canal com o mesmo nome não se repete.
  assert.equal((await chamar(SUP, 'POST', `/api/fornecedores/${f.id}/canais`, { canal: 'whatsapp', vendedor: 'ana' })).status, 409);
  // Canal é obrigatório; link precisa ser válido.
  assert.equal((await chamar(SUP, 'POST', `/api/fornecedores/${f.id}/canais`, { canal: '' })).status, 400);
  assert.equal((await chamar(SUP, 'POST', `/api/fornecedores/${f.id}/canais`, { canal: 'Site', url: 'javascript:alert(1)' })).status, 400);
  // Alterar exige motivo.
  assert.equal((await chamar(SUP, 'PUT', `/api/fornecedores/${f.id}/canais/${c2.id}`, { canal: 'WhatsApp', vendedor: 'Ana Paula', versao: c2.versao })).status, 400);
  const alt = ok(await chamar(SUP, 'PUT', `/api/fornecedores/${f.id}/canais/${c2.id}`, { canal: 'WhatsApp', vendedor: 'Ana Paula', versao: c2.versao, motivo: 'nome completo' }));
  ok(await chamar(SUP, 'POST', `/api/fornecedores/${f.id}/canais/${c2.id}/situacao`, { ativo: false, versao: alt.versao, motivo: 'número desativado' }));
  const det = ok(await chamar(SUP, 'GET', `/api/fornecedores/${f.id}`));
  assert.equal(det.canais.length, 2);
  assert.equal(det.canais.find((c) => c.id === c2.id).ativo, false);
  // Só Suprimentos (ou ADM) cadastra canais.
  assert.equal((await chamar(SOL, 'POST', `/api/fornecedores/${f.id}/canais`, { canal: 'Amazon' })).status, 403);
  // Histórico do fornecedor registra os canais.
  const h = ok(await chamar(SUP, 'GET', `/api/historico/fornecedor/${f.id}`));
  assert.ok(h.some((x) => x.acao === 'Canal de compra desativado' && x.motivo === 'número desativado'));
});

test('a proposta de cotação usa um canal ativo do próprio fornecedor', async () => {
  const centros = ok(await chamar(SOL, 'GET', '/api/centros'));
  const manut = centros.find((c) => c.nome === 'Manutenção');
  const ped = ok(await chamar(SOL, 'POST', '/api/pedidos', {
    centro_id: manut.id, itens: [{ nome: 'Lixa 120', categoria: 'Consumíveis', unidade: 'un', quantidade: 10, descricao: 'Para teste', data_desejada: '2030-02-01', prioridade: 'MEDIA' }],
  }), 201);
  const it = ped.itens[0];
  ok(await chamar('gerente.teste@innomaker.test', 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: it.id, versao: it.versao, resultado: 'APROVADO' }] }));
  const lista = ok(await chamar(SUP, 'GET', '/api/fornecedores'));
  const nautica = lista.find((f) => f.nome === 'Náutica Exemplo');
  const eletrica = lista.find((f) => f.nome === 'Elétrica Teste');
  const zap = nautica.canais.find((c) => c.canal === 'WhatsApp');
  // Canal de outro fornecedor é recusado.
  assert.equal((await chamar(SUP, 'POST', `/api/itens/${it.id}/cotacoes`, { fornecedor_id: eletrica.id, canal_id: zap.id, unitario: 3 })).status, 400);
  const cot = ok(await chamar(SUP, 'POST', `/api/itens/${it.id}/cotacoes`, { fornecedor_id: nautica.id, canal_id: zap.id, unitario: 3 }), 201);
  assert.equal(cot.canal_id, zap.id);
  const det = ok(await chamar(SUP, 'GET', `/api/itens/${it.id}`));
  assert.equal(det.cotacoes.find((c) => c.id === cot.id).canal_nome, 'WhatsApp · Carlos (vendas)');
});
