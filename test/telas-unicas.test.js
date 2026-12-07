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

test('Calendário único: cada pessoa recebe só as camadas que são dela; o ADM, todas', async () => {
  const camadas = async (quem) => ok(await chamar(quem, 'GET', '/api/calendario/geral?mes=2030-01')).camadas.map((c) => c.id);
  assert.deepEqual(await camadas(P.adm), ['MINHAS', 'COMPRAS', 'FINANCEIRO', 'LAVA', 'MANUTENCAO']);
  assert.deepEqual(await camadas(P.sol), ['MINHAS']);
  const sup = await camadas(P.sup);
  assert.ok(sup.includes('COMPRAS') && sup.includes('LAVA') && !sup.includes('FINANCEIRO') && !sup.includes('MANUTENCAO'));
  assert.ok((await camadas(P.fin)).includes('FINANCEIRO'));
  assert.ok((await camadas(P.gestor)).includes('MANUTENCAO'));
  // Mês inválido cai no mês atual.
  assert.match(ok(await chamar(P.sol, 'GET', '/api/calendario/geral?mes=xx')).mes, /^\d{4}-\d{2}$/);
});

test('Inspeções única: número de quem vê todas = todas as pendentes; dos outros = as suas', async () => {
  const sup = ok(await chamar(P.sup, 'GET', '/api/painel')).pendencias;
  assert.equal(sup.inspecoes_geral, sup.inspecoes_todas);
  const sol = ok(await chamar(P.sol, 'GET', '/api/painel')).pendencias;
  assert.equal(sol.inspecoes_geral, sol.inspecoes);
});

test('Financeiro teste: o grupo TesteFinanceiro age como Financeiro nas rotas, sem receber os avisos do Financeiro', async () => {
  const { publico, permissoesEfetivas } = await import('../src/lib/auth.js');
  const u = { id: 99, email: 'x@innomaker.test', nome: 'X', permissoes: [], grupos: ['funcionarios', 'TesteFinanceiro'], ativo: true };
  const p = publico(u);
  assert.ok(p.permissoes.includes('teste_financeiro'));
  assert.ok(p.permissoes.includes('financeiro'));
  assert.equal(p.financeiro_teste, true);
  assert.ok(!permissoesEfetivas(u).includes('financeiro')); // avisos e e-mails do Financeiro não vão para ela
  // Quem já é do Financeiro de verdade continua vendo o Financeiro normal.
  const fin = publico({ ...u, grupos: ['funcionarios', 'Compras_Financeiro', 'TesteFinanceiro'] });
  assert.equal(fin.financeiro_teste, false);
});
