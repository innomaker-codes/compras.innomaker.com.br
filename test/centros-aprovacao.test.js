// Financeiro altera centros de custo, mas a alteração só vale depois da aprovação do ADM.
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
const ADM = 'rebecacarvalho.innomaker@gmail.com';
const FIN = 'financeiro.teste@innomaker.test';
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
const centro = async (nome) => (ok(await chamar(ADM, 'GET', '/api/centros'))).find((c) => c.nome === nome);

test('alteração do Financeiro fica pendente e só vale com a aprovação do ADM', async () => {
  const c = await centro('Marketing');
  const r = ok(await chamar(FIN, 'PUT', `/api/centros/${c.id}`, {
    nome: 'Marketing e Comunicação', gerente_id: c.gerente_id, diretor_id: c.diretor_id, versao: c.versao, motivo: 'Área ampliada',
  }), 202);
  assert.equal(r.pendente, true);
  // Nada mudou ainda.
  assert.equal((await centro('Marketing')).versao, c.versao);
  // Segundo pedido para o mesmo centro é recusado enquanto o primeiro está pendente.
  assert.equal((await chamar(FIN, 'PUT', `/api/centros/${c.id}`, {
    nome: 'Outro nome', gerente_id: c.gerente_id, diretor_id: c.diretor_id, versao: c.versao, motivo: 'Outra ideia',
  })).status, 409);
  // O ADM recebe o aviso e aprova.
  const avisos = ok(await chamar(ADM, 'GET', '/api/notificacoes'));
  assert.ok(avisos.some((n) => n.titulo.includes('aguarda sua aprovação')));
  const pend = ok(await chamar(ADM, 'GET', '/api/centros/alteracoes')).find((a) => a.id === r.alteracao.id);
  assert.equal(pend.estado, 'PENDENTE');
  // Só o ADM decide.
  assert.equal((await chamar(FIN, 'POST', `/api/centros/alteracoes/${pend.id}/decisao`, { resultado: 'APROVADO', versao: pend.versao })).status, 403);
  ok(await chamar(ADM, 'POST', `/api/centros/alteracoes/${pend.id}/decisao`, { resultado: 'APROVADO', versao: pend.versao }));
  assert.ok(await centro('Marketing e Comunicação'));
  const h = ok(await chamar(ADM, 'GET', `/api/historico/centro_custo/${c.id}`));
  assert.ok(h.some((x) => x.acao === 'Centro de custo alterado' && x.motivo.includes('aprovado por')));
});

test('criação pedida pelo Financeiro é conferida na hora e criada só na aprovação', async () => {
  // Dados inválidos são recusados já no pedido (projeto sem diretor).
  assert.equal((await chamar(FIN, 'POST', '/api/centros', { tipo: 'PROJETO', numero: '150', nome: 'Projeto Novo', gerente_id: 2 })).status, 400);
  const r = ok(await chamar(FIN, 'POST', '/api/centros', { tipo: 'PROJETO', numero: '150', nome: 'Projeto Novo', gerente_id: 2, diretor_id: 3 }), 202);
  assert.equal(await centro('Projeto Novo'), undefined);
  const a = r.alteracao;
  // Recusa exige motivo.
  assert.equal((await chamar(ADM, 'POST', `/api/centros/alteracoes/${a.id}/decisao`, { resultado: 'RECUSADO', versao: a.versao })).status, 400);
  ok(await chamar(ADM, 'POST', `/api/centros/alteracoes/${a.id}/decisao`, { resultado: 'RECUSADO', motivo: 'Número reservado', versao: a.versao }));
  assert.equal(await centro('Projeto Novo'), undefined);
  // Outro pedido, agora aprovado: o projeto é criado com o código PRJ-151.
  const r2 = ok(await chamar(FIN, 'POST', '/api/centros', { tipo: 'PROJETO', numero: '151', nome: 'Projeto Novo', gerente_id: 2, diretor_id: 3 }), 202);
  ok(await chamar(ADM, 'POST', `/api/centros/alteracoes/${r2.alteracao.id}/decisao`, { resultado: 'APROVADO', versao: r2.alteracao.versao }));
  assert.equal((await centro('Projeto Novo')).codigo, 'PRJ-151');
});

test('ADM altera direto; quem não é do Financeiro não pede alteração', async () => {
  const c = await centro('Operação');
  ok(await chamar(ADM, 'PUT', `/api/centros/${c.id}`, { nome: 'Operação', gerente_id: c.gerente_id, diretor_id: c.diretor_id, etiqueta_obrigatoria: true, versao: c.versao, motivo: 'Exigir etiqueta' }));
  assert.equal((await centro('Operação')).etiqueta_obrigatoria, true);
  assert.equal((await chamar(SOL, 'PUT', `/api/centros/${c.id}`, { nome: 'X', versao: 2, motivo: 'tentativa' })).status, 403);
  assert.equal((await chamar(SOL, 'GET', '/api/centros/alteracoes')).status, 403);
});

test('pedido feito sobre dados antigos não sobrescreve uma mudança posterior', async () => {
  const c = await centro('Administração');
  const r = ok(await chamar(FIN, 'POST', `/api/centros/${c.id}/situacao`, { ativo: false, versao: c.versao, motivo: 'Área extinta' }), 202);
  // O ADM muda o centro antes de decidir o pedido.
  ok(await chamar(ADM, 'PUT', `/api/centros/${c.id}`, { nome: 'Administração Geral', gerente_id: c.gerente_id, diretor_id: c.diretor_id, versao: c.versao, motivo: 'Renomeada' }));
  assert.equal((await chamar(ADM, 'POST', `/api/centros/alteracoes/${r.alteracao.id}/decisao`, { resultado: 'APROVADO', versao: r.alteracao.versao })).status, 409);
  // Quem pediu pode desistir.
  ok(await chamar(FIN, 'POST', `/api/centros/alteracoes/${r.alteracao.id}/cancelar`, {}));
  assert.equal((await centro('Administração Geral')).ativo, true);
});
