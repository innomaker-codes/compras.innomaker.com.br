// FAQ do site inteiro (docs/faq.md): assuntos, quem cuida de cada um, "Não achei: enviar pergunta",
// resposta para quem perguntou (com publicação opcional no FAQ) e o número no menu.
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
const pendencias = async (quem) => ok(await chamar(quem, 'GET', '/api/painel')).pendencias;

test('cada área cuida do seu assunto; o ADM, de todos', async () => {
  assert.deepEqual(ok(await chamar(P.sup, 'GET', '/api/faq/papel')).cuida.sort(), ['COMPRAS', 'ESTOQUE', 'LAVA']);
  assert.deepEqual(ok(await chamar(P.fin, 'GET', '/api/faq/papel')).cuida.sort(), ['FINANCEIRO', 'REEMBOLSO']);
  assert.deepEqual(ok(await chamar(P.sol, 'GET', '/api/faq/papel')).cuida, []);
  assert.equal(ok(await chamar(P.adm, 'GET', '/api/faq/papel')).cuida.length, 7);

  // Suprimentos inclui em Compras, mas não em Reembolso; equipamento só vale em Manutenção.
  const f = ok(await chamar(P.sup, 'POST', '/api/faq', { assunto: 'COMPRAS', problema: 'Quanto tempo leva uma cotação?', solucao: 'Até 3 dias úteis.', estoque_id: 1 }), 201);
  assert.equal(f.assunto, 'COMPRAS');
  assert.equal(f.estoque_id, null);
  assert.equal((await chamar(P.sup, 'POST', '/api/faq', { assunto: 'REEMBOLSO', problema: 'x', solucao: 'y' })).status, 403);
  assert.equal((await chamar(P.sol, 'POST', '/api/faq', { assunto: 'GERAL', problema: 'x', solucao: 'y' })).status, 403);
  ok(await chamar(P.adm, 'POST', '/api/faq', { assunto: 'GERAL', problema: 'Como entro no sistema?', solucao: 'Com o login da Innomaker.' }), 201);

  // O Financeiro não edita a pergunta de Compras; Suprimentos não passa a pergunta para um assunto que não cuida.
  assert.equal((await chamar(P.fin, 'PUT', `/api/faq/${f.id}`, { ...f, solucao: 'z' })).status, 403);
  assert.equal((await chamar(P.sup, 'PUT', `/api/faq/${f.id}`, { ...f, assunto: 'FINANCEIRO' })).status, 403);
  ok(await chamar(P.sup, 'PUT', `/api/faq/${f.id}`, { ...f, assunto: 'ESTOQUE' }));

  // Todo mundo consulta, com filtro por assunto.
  const todas = ok(await chamar(P.sol, 'GET', '/api/faq'));
  assert.ok(todas.some((x) => x.id === f.id && x.assunto === 'ESTOQUE'));
  assert.ok(ok(await chamar(P.sol, 'GET', '/api/faq?assunto=GERAL')).every((x) => x.assunto === 'GERAL'));
});

test('não achei: a pergunta vai para quem cuida, a resposta volta para quem perguntou e pode ir para o FAQ', async () => {
  const antes = (await pendencias(P.fin)).faq_perguntas || 0;
  assert.equal((await pendencias(P.sol)).faq_perguntas, undefined); // não cuida de nada: sem número

  const pg = ok(await chamar(P.sol, 'POST', '/api/faq/perguntas', { assunto: 'REEMBOLSO', pergunta: 'Em quantos dias cai o reembolso?', detalhe: 'Paguei um frete.' }), 201);
  assert.equal(pg.estado, 'ABERTA');
  assert.equal((await pendencias(P.fin)).faq_perguntas, antes + 1);
  assert.ok(ok(await chamar(P.fin, 'GET', '/api/notificacoes')).some((a) => a.titulo.includes('Reembolso')));
  assert.ok(ok(await chamar(P.fin, 'GET', '/api/faq/perguntas?escopo=responder')).some((x) => x.id === pg.id));
  assert.ok(!ok(await chamar(P.sup, 'GET', '/api/faq/perguntas?escopo=responder')).some((x) => x.id === pg.id));
  assert.ok(ok(await chamar(P.sol, 'GET', '/api/faq/perguntas?escopo=minhas')).some((x) => x.id === pg.id));

  // Só quem cuida responde.
  assert.equal((await chamar(P.sup, 'POST', `/api/faq/perguntas/${pg.id}/responder`, { resposta: 'x' })).status, 403);
  const r = ok(await chamar(P.fin, 'POST', `/api/faq/perguntas/${pg.id}/responder`, {
    resposta: 'Em até 5 dias úteis depois da aprovação.', publicar: true, problema: 'Em quanto tempo o reembolso é pago?', versao: pg.versao,
  }));
  assert.equal(r.estado, 'RESPONDIDA');
  assert.equal(r.faq.assunto, 'REEMBOLSO');
  assert.equal(r.faq.problema, 'Em quanto tempo o reembolso é pago?');
  assert.equal(r.faq.solucao, 'Em até 5 dias úteis depois da aprovação.');
  assert.equal((await pendencias(P.fin)).faq_perguntas, antes);
  assert.ok(ok(await chamar(P.sol, 'GET', '/api/notificacoes')).some((a) => a.titulo.includes('respondida')));
  const minha = ok(await chamar(P.sol, 'GET', '/api/faq/perguntas?escopo=minhas')).find((x) => x.id === pg.id);
  assert.equal(minha.resposta, 'Em até 5 dias úteis depois da aprovação.');
  assert.ok(ok(await chamar(P.sol, 'GET', '/api/faq?assunto=REEMBOLSO')).some((x) => x.id === r.faq.id));
  assert.equal((await chamar(P.fin, 'POST', `/api/faq/perguntas/${pg.id}/responder`, { resposta: 'de novo' })).status, 400);

  // Sem publicar: só quem perguntou recebe. Assunto errado: quem cuida passa para o certo.
  const pg2 = ok(await chamar(P.sol, 'POST', '/api/faq/perguntas', { assunto: 'FINANCEIRO', pergunta: 'Como peço um material?' }), 201);
  ok(await chamar(P.fin, 'POST', `/api/faq/perguntas/${pg2.id}/assunto`, { assunto: 'COMPRAS', versao: pg2.versao }));
  assert.ok(ok(await chamar(P.sup, 'GET', '/api/faq/perguntas?escopo=responder')).some((x) => x.id === pg2.id && x.estado === 'ABERTA'));
  const r2 = ok(await chamar(P.sup, 'POST', `/api/faq/perguntas/${pg2.id}/responder`, { resposta: 'Em Minhas › Solicitações › Nova solicitação.' }));
  assert.equal(r2.faq, null);
  assert.equal(r2.faq_id, null);
});

test('Manutenção: grupo de gestão cuida; perguntas sem ninguém responsável vão para o ADM', async () => {
  const tec = ok(await chamar(P.tec, 'GET', '/api/faq/papel')).cuida;
  assert.ok(!tec.includes('MANUTENCAO'));
  assert.equal((await chamar(P.tec, 'POST', '/api/faq', { assunto: 'MANUTENCAO', problema: 'x', solucao: 'y' })).status, 403);
  ok(await chamar(P.gestor, 'POST', '/api/faq', { assunto: 'MANUTENCAO', problema: 'Como peço manutenção?', solucao: 'Pelo QR do equipamento.' }), 201);
  const pg = ok(await chamar(P.sol, 'POST', '/api/faq/perguntas', { assunto: 'GERAL', pergunta: 'Posso usar no celular?' }), 201);
  assert.ok(ok(await chamar(P.adm, 'GET', '/api/faq/perguntas?escopo=responder')).some((x) => x.id === pg.id));
  assert.ok((await pendencias(P.adm)).faq_perguntas >= 1);
});
