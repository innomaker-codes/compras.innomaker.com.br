// Telas únicas: Calendário (camadas por pessoa) e Inspeções (número sem contar duas vezes).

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
const { obterBanco } = await import('../src/db/index.js');

const P = {
  adm: 'rebecacarvalho.innomaker@gmail.com',
  gestor: 'gerente.teste@innomaker.test',
  tec: 'tecnico.teste@innomaker.test',
  sol: 'solicitante.teste@innomaker.test',
  sup: 'suprimentos.teste@innomaker.test',
  fin: 'financeiro.teste@innomaker.test',
};
let base;
let servidor;

before(async () => {
  await semear();
  ({ server: servidor } = await criarServidor());
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
});
after(() => new Promise((r) => servidor.close(r)));

async function chamar(email, metodo, url, dados) {
  const headers = { Cookie: `dev_email=${email}`, Accept: 'application/json' };
  if (metodo !== 'GET') { headers['Content-Type'] = 'application/json'; headers['X-Request-Id'] = crypto.randomUUID(); }
  const r = await fetch(base + url, { method: metodo, headers, body: dados ? JSON.stringify(dados) : undefined });
  const txt = await r.text();
  let corpo;
  try { corpo = JSON.parse(txt); } catch { corpo = txt; }
  return { status: r.status, corpo };
}
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.corpo)); return r.corpo; };

// 18/12/2026: as mesmas camadas para todos, mesmo vazias; cada data numa camada só, a do assunto; Minhas datas
// só com as tarefas avulsas e pessoais; todas as folgas, férias, atestados e provas em RH.
test('Calendário único: as mesmas camadas para todos, mesmo vazias', async () => {
  const TODAS = ['MINHAS', 'COMPRAS', 'FINANCEIRO', 'LAVA', 'MANUTENCAO', 'ENGENHARIA', 'RH', 'EVENTOS'];
  for (const quem of Object.values(P)) {
    assert.deepEqual(ok(await chamar(quem, 'GET', '/api/calendario/geral?mes=2030-01')).camadas.map((c) => c.id), TODAS, quem);
  }
  // Mês inválido cai no mês atual.
  assert.match(ok(await chamar(P.sol, 'GET', '/api/calendario/geral?mes=xx')).mes, /^\d{4}-\d{2}$/);
});

test('Calendário: cada data numa camada só; Minhas datas só com tarefas; folgas e férias em RH', async () => {
  const db = await obterBanco();
  const idDe = async (email) => (await db.query('select id, nome from usuarios where lower(email) = $1', [email])).rows[0];
  const cal = async (quem) => ok(await chamar(quem, 'GET', '/api/calendario/geral?mes=2030-03')).eventos;
  const camadasDe = (lista, f) => lista.filter(f).map((e) => e.camada);
  const centro = ok(await chamar(P.sol, 'GET', '/api/centros')).find((c) => c.nome === 'Manutenção');
  const item = { nome: 'Item do calendário', categoria: 'Consumíveis', unidade: 'un', quantidade: 1, preco_estimado: 10, frete: 0, link_referencia: 'https://loja.exemplo/x', descricao: 'Teste', data_desejada: '2030-03-12', prioridade: 'MEDIA' };
  const doSol = ok(await chamar(P.sol, 'POST', '/api/pedidos', { centro_id: centro.id, itens: [item] }), 201);
  const doAdm = ok(await chamar(P.adm, 'POST', '/api/pedidos', { centro_id: centro.id, itens: [{ ...item, nome: 'Item do ADM' }] }), 201);
  assert.ok((await chamar(P.sol, 'POST', '/api/tarefas', { titulo: 'Ligar para o fornecedor', prazo: '2030-03-13' })).status < 300);
  const sol = await idDe(P.sol);
  const tec = await idDe(P.tec);
  for (const p of [sol, tec]) await db.query('insert into rh_funcionarios (usuario_id, matricula) values ($1, $2) on conflict do nothing', [p.id, `cal-${p.id}`]);
  await db.query(`insert into rh_pedidos (usuario_id, tipo, inicio, fim, estado) values
    ($1, 'FERIAS', '2030-03-16', '2030-03-20', 'APROVADO'), ($2, 'FERIAS', '2030-03-23', '2030-03-24', 'APROVADO'), ($2, 'ATESTADO', '2030-03-19', '2030-03-19', 'APROVADO')`, [sol.id, tec.id]);

  const doSolicitante = await cal(P.sol);
  assert.deepEqual(camadasDe(doSolicitante, (e) => e.link === `pedido?id=${doSol.id}`), ['COMPRAS'], 'o meu pedido fica em Compras');
  assert.ok(doSolicitante.some((e) => e.camada === 'MINHAS' && e.titulo === 'Ligar para o fornecedor'));
  assert.ok(doSolicitante.filter((e) => e.camada === 'MINHAS').every((e) => ['TAREFA', 'TAREFA_PESSOAL'].includes(e.tipo)), 'Minhas datas só com tarefas');
  assert.deepEqual(camadasDe(doSolicitante, (e) => e.tipo === 'MEU_RH'), ['RH'], 'as minhas férias ficam em RH, uma vez');
  assert.deepEqual(camadasDe(doSolicitante, (e) => e.titulo === `Férias: ${tec.nome}`), ['RH'], 'as férias dos outros, em RH para todos');
  assert.ok(!doSolicitante.some((e) => e.titulo === `Atestado: ${tec.nome}`), 'atestado dos outros só para o RH');

  const doAdmin = await cal(P.adm);
  assert.deepEqual(camadasDe(doAdmin, (e) => e.link === `pedido?id=${doAdm.id}`), ['COMPRAS'], 'o meu pedido aparece uma vez, mesmo vendo as compras de todos');
  assert.deepEqual(camadasDe(doAdmin, (e) => e.titulo === `Atestado: ${tec.nome}`), ['RH']);
  const doRh = doAdmin.filter((e) => e.camada === 'RH').map((e) => `${e.data}|${e.titulo}`);
  assert.equal(new Set(doRh).size, doRh.length, 'nenhuma ausência repetida');
});

test('Inspeções única: número de quem vê todas = todas as pendentes; dos outros = as suas', async () => {
  const sup = ok(await chamar(P.sup, 'GET', '/api/painel')).pendencias;
  assert.equal(sup.inspecoes_geral, sup.inspecoes_todas);
  const sol = ok(await chamar(P.sol, 'GET', '/api/painel')).pendencias;
  assert.equal(sol.inspecoes_geral, sol.inspecoes);
});

test('grupo antigo de teste não libera acesso ao Financeiro oficial', async () => {
  const { publico } = await import('../src/lib/auth.js');
  const u = { id: 99, email: 'x@innomaker.test', nome: 'X', permissoes: [], grupos: ['Grupo_Funcionarios', 'TesteFinanceiro'], ativo: true };
  const p = publico(u);
  assert.ok(!p.permissoes.includes('teste_financeiro'));
  assert.ok(!p.permissoes.includes('financeiro'));
});
