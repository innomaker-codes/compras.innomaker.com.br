// Formulário de reembolso igual ao da Central de Suprimentos: departamento, vários favorecidos e
// centros num envio só (um reembolso por favorecido + centro), PDF único e dados bancários mascarados.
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
const GER = 'gerente.teste@innomaker.test';
const SOL = 'solicitante.teste@innomaker.test';
const FIN = 'financeiro.teste@innomaker.test';
const ADM = 'rebecacarvalho.innomaker@gmail.com';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64');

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
const anexo = async (email) => ok(await chamar(email, 'POST', '/api/documentos', { tipo: 'COMPROVANTE', nome: 'c.pdf', conteudo: PDF }), 201);

test('formulário: quem pode, departamentos, centros e dados bancários mascarados', async () => {
  const semPermissao = ok(await chamar(SOL, 'GET', '/api/reembolsos/formulario'));
  assert.equal(semPermissao.pode, false);
  assert.ok(semPermissao.autorizados.some((p) => p.email === GER && /Gerente de/.test(p.papeis)));
  const f = ok(await chamar(GER, 'GET', '/api/reembolsos/formulario'));
  assert.equal(f.pode, true);
  assert.ok(f.departamentos.includes('Engenharia'));
  assert.ok(f.centros.length >= 2);
  assert.equal(f.meu_banco, null);
  // Só o ADM cadastra: nem a própria pessoa nem o Financeiro.
  assert.equal((await chamar(GER, 'PUT', `/api/usuarios/${f.eu.id}/dados-bancarios`, { banco: 'x', pix: 'y' })).status, 403);
  assert.equal((await chamar(FIN, 'PUT', `/api/usuarios/${f.eu.id}/dados-bancarios`, { banco: 'x', pix: 'y' })).status, 403);
  ok(await chamar(ADM, 'PUT', `/api/usuarios/${f.eu.id}/dados-bancarios`, { banco: '260 - Nubank', pix: '21999990706' }));
  const f2 = ok(await chamar(GER, 'GET', '/api/reembolsos/formulario'));
  assert.equal(f2.meu_banco.texto, '260 - Nubank | PIX ***0706');
  assert.equal(f2.funcionarios.find((p) => p.id === f.eu.id).banco, '260 - Nubank | PIX ***0706');
});

test('um envio vira um reembolso por favorecido e centro, com PDF único', async () => {
  const f = ok(await chamar(GER, 'GET', '/api/reembolsos/formulario'));
  const [c1, c2] = f.centros;
  const sol = f.funcionarios.find((p) => p.nome && p.id !== f.eu.id);
  const doc = await anexo(GER);
  const desp = (fav, centro, valor) => ({ favorecido_id: fav, centro_id: centro.id, data: f.hoje, descricao: 'Uber', categoria: f.categorias[0], valor, documento_id: doc.id });
  // Departamento fora da lista e data futura são recusados.
  assert.equal((await chamar(GER, 'POST', '/api/reembolsos/lote', { departamento: 'Outro', despesas: [desp(f.eu.id, c1, 10)] })).status, 400);
  assert.equal((await chamar(GER, 'POST', '/api/reembolsos/lote', { departamento: 'Engenharia', despesas: [{ ...desp(f.eu.id, c1, 10), data: '2999-01-01' }] })).status, 400);
  // Quem não pode pedir é recusado.
  assert.equal((await chamar(SOL, 'POST', '/api/reembolsos/lote', { departamento: 'Engenharia', despesas: [desp(f.eu.id, c1, 10)] })).status, 403);
  const r = ok(await chamar(GER, 'POST', '/api/reembolsos/lote', {
    departamento: 'Engenharia',
    despesas: [desp(f.eu.id, c1, 10), desp(f.eu.id, c1, 5.5), desp(f.eu.id, c2, 7), desp(sol.id, c1, 20)],
  }), 201);
  assert.equal(r.reembolsos.length, 3);
  assert.equal(r.total, 42.5);
  assert.match(r.lote, /^RBL-\d{4}$/);
  const meu = r.reembolsos.find((x) => x.favorecido === f.eu.nome && x.centro === c1.nome);
  assert.equal(meu.total, 15.5);
  const det = ok(await chamar(FIN, 'GET', `/api/reembolsos/${meu.id}`));
  assert.equal(det.departamento, 'Engenharia');
  assert.equal(det.lote, r.lote);
  assert.equal(det.despesas.length, 2);
  assert.ok(det.despesas.every((d) => d.documento_id === doc.id));
  // O Financeiro vê o PIX completo para pagar.
  assert.equal(det.banco_favorecido, '260 - Nubank | PIX 21999990706');
  // Pode fazer outro envio em seguida (novo comprovante).
  // Sem departamento também vale (o formulário não pede mais).
  const doc2 = await anexo(GER);
  const r2 = ok(await chamar(GER, 'POST', '/api/reembolsos/lote', { despesas: [{ ...desp(f.eu.id, c2, 3), documento_id: doc2.id }] }), 201);
  assert.notEqual(r2.lote, r.lote);
  // Comprovante já usado não serve de novo.
  assert.equal((await chamar(GER, 'POST', '/api/reembolsos/lote', { departamento: 'Diretoria', despesas: [desp(f.eu.id, c2, 3)] })).status, 400);
});
