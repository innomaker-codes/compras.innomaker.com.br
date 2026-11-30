// Testes automáticos das regras do servidor. Rodam num banco em memória, sem tocar nos seus dados.
// Uso: npm test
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
const ADM = 'rebecacarvalho.innomaker@gmail.com';
const SOLICITANTE = 'solicitante.teste@innomaker.test';

before(async () => {
  await semear();
  ({ server: servidor } = await criarServidor());
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(() => new Promise((r) => servidor.close(r)));

async function chamar(email, metodo, url, dados, opId = crypto.randomUUID()) {
  const headers = { Cookie: `dev_email=${email}`, Accept: 'application/json' };
  if (metodo !== 'GET') {
    headers['Content-Type'] = 'application/json';
    headers['X-Request-Id'] = opId;
  }
  const r = await fetch(base + url, { method: metodo, headers, body: dados ? JSON.stringify(dados) : undefined });
  return { status: r.status, corpo: await r.json() };
}

test('quem está logado recebe suas permissões', async () => {
  const r = await chamar(ADM, 'GET', '/api/me');
  assert.equal(r.status, 200);
  assert.equal(r.corpo.usuario.adm, true);
});

test('primeiro acesso cria a pessoa com Solicitação e Minhas solicitações', async () => {
  const r = await chamar('nova.pessoa@innomaker.test', 'GET', '/api/me');
  assert.deepEqual(r.corpo.usuario.permissoes, ['solicitacao', 'minhas', 'manutencao']); // hoje todo funcionário é técnico de manutenção
});

test('projeto recebe código PRJ com 3 dígitos e repetir o envio não duplica', async () => {
  const opId = crypto.randomUUID();
  const dados = { tipo: 'PROJETO', numero: '23', nome: 'Projeto de Teste A', gerente_id: 2, diretor_id: 3 };
  const a = await chamar(ADM, 'POST', '/api/centros', dados, opId);
  assert.equal(a.status, 201);
  assert.equal(a.corpo.codigo, 'PRJ-023');
  const b = await chamar(ADM, 'POST', '/api/centros', dados, opId);
  assert.equal(b.corpo.id, a.corpo.id);
  const lista = await chamar(ADM, 'GET', '/api/centros');
  assert.equal(lista.corpo.filter((c) => c.codigo === 'PRJ-023').length, 1);
});

test('número de projeto repetido é recusado', async () => {
  const r = await chamar(ADM, 'POST', '/api/centros', { tipo: 'PROJETO', numero: '023', nome: 'Outro', gerente_id: 2, diretor_id: 3 });
  assert.equal(r.status, 409);
});

test('projeto sem diretor é recusado', async () => {
  const r = await chamar(ADM, 'POST', '/api/centros', { tipo: 'PROJETO', numero: '24', nome: 'Sem diretor', gerente_id: 2 });
  assert.equal(r.status, 400);
});

test('quem não é ADM não cria centro de custo', async () => {
  const r = await chamar(SOLICITANTE, 'POST', '/api/centros', { tipo: 'AREA', nome: 'Teste', gerente_id: 2, diretor_id: 3 });
  assert.equal(r.status, 403);
});

test('alteração com versão antiga é recusada (outra pessoa alterou antes)', async () => {
  const r = await chamar(ADM, 'PUT', '/api/centros/1', { nome: 'LAVA', gerente_id: 2, diretor_id: 3, versao: 99, motivo: 'teste de conflito' });
  assert.equal(r.status, 409);
});

test('alteração sem motivo é recusada', async () => {
  const r = await chamar(ADM, 'PUT', '/api/centros/1', { nome: 'LAVA', gerente_id: 2, diretor_id: 3, versao: 1 });
  assert.equal(r.status, 400);
});

test('não remove o último administrador', async () => {
  const r = await chamar(ADM, 'PUT', '/api/usuarios/1', { permissoes: [], ativo: false, versao: 1, motivo: 'desativar a única administradora' });
  assert.equal(r.status, 400);
});

test('não desativa quem ainda aprova em centros de custo', async () => {
  const r = await chamar(ADM, 'PUT', '/api/usuarios/2', { permissoes: ['solicitacao'], ativo: false, versao: 1, motivo: 'saiu da empresa' });
  assert.equal(r.status, 400);
});

test('CNPJ inválido é recusado e CNPJ repetido também', async () => {
  const a = await chamar(ADM, 'POST', '/api/fornecedores', { nome: 'X', documento: '11.222.333/0001-82' });
  assert.equal(a.status, 400);
  const b = await chamar(ADM, 'POST', '/api/fornecedores', { nome: 'Y', documento: '11.222.333/0001-81' });
  assert.equal(b.status, 409);
});

test('toda gravação fica na auditoria com motivo', async () => {
  const c = (await chamar(ADM, 'GET', '/api/centros/1')).corpo;
  const r = await chamar(ADM, 'PUT', '/api/centros/1', { nome: 'LAVA 2', gerente_id: 2, diretor_id: 3, versao: c.versao, motivo: 'renomeado no teste' });
  assert.equal(r.status, 200);
  const h = await chamar(ADM, 'GET', '/api/historico/centro_custo/1');
  assert.equal(h.corpo[0].motivo, 'renomeado no teste');
  assert.equal(h.corpo[0].antes.nome, 'LAVA');
  assert.equal(h.corpo[0].depois.nome, 'LAVA 2');
});

test('gravação vinda de outro site é bloqueada', async () => {
  const r = await fetch(`${base}/api/locais`, {
    method: 'POST',
    headers: { Cookie: `dev_email=${ADM}`, 'Content-Type': 'application/json', 'X-Request-Id': crypto.randomUUID(), Origin: 'https://site-estranho.com' },
    body: JSON.stringify({ nome: 'Invasão' }),
  });
  assert.equal(r.status, 403);
});
