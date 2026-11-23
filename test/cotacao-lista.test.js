// Números do projeto só para o Gerente, o Diretor e o ADM; Financeiro e Suprimentos não veem
// projetos. Suprimentos só vê a lista quando o Gerente pede a cotação (pode pedir várias vezes).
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
  adm: 'rebecacarvalho.innomaker@gmail.com',
  gerente: 'gerente.teste@innomaker.test',
  sup: 'suprimentos.teste@innomaker.test',
  fin: 'financeiro.teste@innomaker.test',
  sol: 'solicitante.teste@innomaker.test',
};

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
const ctx = {};

test('números só para Gerente, Diretor e ADM; Financeiro e Suprimentos não veem projetos', async () => {
  const doGerente = ok(await chamar(P.gerente, 'GET', '/api/projetos'));
  ctx.lava = doGerente.find((p) => p.codigo === 'PRJ-101');
  ctx.nab = doGerente.find((p) => p.codigo === 'PRJ-102');
  assert.ok(Number(ctx.lava.orcado) > 0);
  assert.equal(ok(await chamar(P.gerente, 'GET', `/api/projetos/${ctx.lava.id}`)).ve_numeros, true);
  assert.equal(ok(await chamar(P.adm, 'GET', `/api/projetos/${ctx.lava.id}`)).ve_numeros, true);
  // Quem está no grupo do projeto abre a lista, mas não edita nem vê preços e números.
  const doResp = ok(await chamar(P.sol, 'GET', `/api/projetos/${ctx.lava.id}`));
  assert.equal(doResp.ve_numeros, false);
  assert.equal(doResp.pode_editar, false);
  assert.equal(doResp.responsavel_nome, undefined); // o centro de custo não tem mais Responsável
  assert.equal(doResp.fechamento_vigente.total, null);
  const mats = ok(await chamar(P.sol, 'GET', `/api/projetos/${ctx.lava.id}/materiais`));
  assert.ok(mats.length && mats.every((m) => m.preco === null && m.total === null));
  assert.equal((await chamar(P.sol, 'GET', `/api/projetos/${ctx.lava.id}/resumo`)).status, 403);
  // Suprimentos e Financeiro: nada de projetos.
  for (const quem of [P.sup, P.fin]) {
    assert.ok(!ok(await chamar(quem, 'GET', '/api/projetos')).some((p) => p.id === ctx.lava.id));
    assert.equal((await chamar(quem, 'GET', `/api/projetos/${ctx.lava.id}/materiais`)).status, 403);
  }
});

test('só o Gerente, o Diretor e o ADM editam a lista; quem está no grupo não inclui nem fecha', async () => {
  // O Gerente inclui com preço.
  const doGerente = ok(await chamar(P.gerente, 'POST', `/api/projetos/${ctx.nab.id}/materiais`, {
    lista: 'PREVISTA', importacao: 'NAC', categoria: 'Elétrica', nome: 'Relé 12V', quantidade: 4, unidade: 'un', preco: 9.9,
  }), 201);
  assert.equal(Number(doGerente.preco), 9.9);
  // Quem está só no grupo do projeto não inclui material.
  assert.equal((await chamar(P.sol, 'POST', `/api/projetos/${ctx.lava.id}/materiais`, {
    lista: 'NAO_PREVISTA', importacao: 'NAC', categoria: 'Elétrica', nome: 'Borne 4mm', quantidade: 10, unidade: 'un', preco: 50,
  })).status, 403);
  // Fechar a lista prevista é só do Gerente e do Diretor.
  assert.equal((await chamar(P.sol, 'POST', `/api/projetos/${ctx.lava.id}/fechamentos`, {})).status, 403);
});

test('Gerente pede a cotação; Suprimentos cota e conclui; o Gerente usa os preços e pode pedir de novo', async () => {
  // Quem não é Gerente/Diretor não pede.
  assert.equal((await chamar(P.sol, 'POST', `/api/projetos/${ctx.nab.id}/cotacoes-lista`, { lista: 'PREVISTA' })).status, 403);
  const cl = ok(await chamar(P.gerente, 'POST', `/api/projetos/${ctx.nab.id}/cotacoes-lista`, { lista: 'PREVISTA', observacoes: 'Urgente' }), 201);
  // Uma aberta por vez.
  assert.equal((await chamar(P.gerente, 'POST', `/api/projetos/${ctx.nab.id}/cotacoes-lista`, { lista: 'PREVISTA' })).status, 409);
  // Suprimentos vê o pedido e a lista, sem os preços do orçamento.
  const abertas = ok(await chamar(P.sup, 'GET', '/api/cotacoes-lista'));
  assert.ok(abertas.some((x) => x.id === cl.id));
  const det = ok(await chamar(P.sup, 'GET', `/api/cotacoes-lista/${cl.id}`));
  assert.ok(det.itens.length >= 2);
  assert.ok(det.itens.every((i) => !('preco' in i)));
  assert.equal((await chamar(P.fin, 'GET', `/api/cotacoes-lista/${cl.id}`)).status, 403);
  // Concluir sem cotar nada é recusado; cota e conclui.
  assert.equal((await chamar(P.sup, 'POST', `/api/cotacoes-lista/${cl.id}/concluir`, { versao: det.versao })).status, 400);
  ok(await chamar(P.sup, 'PUT', `/api/cotacoes-lista/${cl.id}/itens`, {
    itens: det.itens.map((i, n) => ({ material_id: i.material_id, unitario: 10 + n, frete: 2, fornecedor: 'Loja Teste', prazo_dias: 5 })),
  }));
  const det2 = ok(await chamar(P.sup, 'GET', `/api/cotacoes-lista/${cl.id}`));
  ok(await chamar(P.sup, 'POST', `/api/cotacoes-lista/${cl.id}/concluir`, { versao: det2.versao }));
  const avisos = ok(await chamar(P.gerente, 'GET', '/api/notificacoes'));
  assert.ok(avisos.some((a) => a.titulo.includes('cotação da lista concluída')));
  // O Gerente vê a última cotação de cada material e usa os preços (lista do NAB em edição).
  const hist = ok(await chamar(P.gerente, 'GET', `/api/projetos/${ctx.nab.id}/cotacoes-lista`));
  assert.equal(hist.ultimas.length, det.itens.length);
  assert.equal((await chamar(P.sol, 'POST', `/api/cotacoes-lista/${cl.id}/aplicar`, {})).status, 403);
  const ap = ok(await chamar(P.gerente, 'POST', `/api/cotacoes-lista/${cl.id}/aplicar`, {}));
  assert.equal(ap.aplicados, det.itens.length);
  const mats = ok(await chamar(P.gerente, 'GET', `/api/projetos/${ctx.nab.id}/materiais`));
  assert.ok(mats.filter((m) => m.lista === 'PREVISTA' && m.ativo).every((m) => Number(m.preco) >= 10));
  // Pode pedir de novo depois de concluída.
  const outra = ok(await chamar(P.gerente, 'POST', `/api/projetos/${ctx.nab.id}/cotacoes-lista`, { lista: 'TODAS' }), 201);
  ok(await chamar(P.gerente, 'POST', `/api/cotacoes-lista/${outra.id}/cancelar`, { motivo: 'Pedido em duplicidade' }));
});
