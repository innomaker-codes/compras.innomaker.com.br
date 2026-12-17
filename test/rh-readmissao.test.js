// Desligamento e readmissão (decisões de 14/12/2026): ao desligar, o RH escolhe o motivo; a pessoa volta pelo
// Readmitir, com a nova data de admissão. O cadastro é o mesmo, o período anterior vai para as Observações do
// funcionário e o banco de horas e os pontos de férias recomeçam. Roda num banco em memória.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.AUTH_MODE = 'dev';
process.env.PGLITE_DIR = 'memory://';
process.env.DB_DRIVER = 'pglite';
process.env.ADMIN_EMAILS = 'rebecacarvalho.innomaker@gmail.com';
process.env.ROTINAS = 'off';
delete process.env.PONTO_URL;

const { criarServidor } = await import('../src/server.js');
const { semear } = await import('../src/db/seed.js');
const { obterBanco } = await import('../src/db/index.js');
const { hojeISO } = await import('../src/lib/http.js');

const ADM = 'rebecacarvalho.innomaker@gmail.com';
const FUNC = 'solicitante.teste@innomaker.test';
const RH = 'estoque.teste@innomaker.test'; // recebe o grupo RH no before
let base;
let servidor;

before(async () => {
  await semear();
  const db = await obterBanco();
  await db.query(`update usuarios set grupos = array_append(grupos, 'Grupo_RH') where email = $1`, [RH]);
  ({ server: servidor } = await criarServidor());
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
  await chamar(RH, 'GET', '/api/rh/funcionarios');
});
after(async () => { await new Promise((r) => servidor.close(r)); });

async function chamar(email, metodo, url, dados) {
  const headers = { Cookie: `dev_email=${email}`, Accept: 'application/json' };
  if (metodo !== 'GET') {
    headers['Content-Type'] = 'application/json';
    headers['X-Request-Id'] = crypto.randomUUID();
  }
  const r = await fetch(base + url, { method: metodo, headers, body: metodo === 'GET' ? undefined : JSON.stringify(dados || {}) });
  const tipo = r.headers.get('content-type') || '';
  return { status: r.status, corpo: tipo.includes('json') ? await r.json() : await r.text() };
}
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.corpo)); return r.corpo; };
const falha = (r, status, texto) => { assert.equal(r.status, status, JSON.stringify(r.corpo)); if (texto) assert.match(r.corpo.erro, texto); };
const ficha = async (uid) => ok(await chamar(RH, 'GET', `/api/rh/funcionarios/${uid}`));
const salvar = async (uid, extra) => {
  const r = await ficha(uid);
  return chamar(RH, 'PUT', `/api/rh/funcionarios/${uid}`, { ...r.funcionario, ...r.ficha.dados, ficha: true, versao: r.funcionario.versao, ...extra });
};
const diasAtras = (n) => new Date(Date.parse(`${hojeISO()}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10);
const br = (iso) => iso.split('-').reverse().join('/');

test('Desligar pede o motivo; readmitir volta o mesmo cadastro com nova admissão, observação e banco e férias do zero', async () => {
  const db = await obterBanco();
  const uid = (await db.query('select id from usuarios where email = $1', [FUNC])).rows[0].id;
  ok(await salvar(uid, { admissao: diasAtras(400), efetivacao: diasAtras(400), obs_funcionario: 'Usa óculos de proteção próprios.' }));

  // Desligar: o motivo é obrigatório numa data nova.
  falha(await salvar(uid, { desligamento: diasAtras(60) }), 400, /motivo do desligamento/);
  ok(await salvar(uid, { desligamento: diasAtras(60), motivo_desligamento: 'PEDIU_DEMISSAO' }));
  let f = (await ficha(uid)).funcionario;
  assert.equal(f.motivo_desligamento, 'PEDIU_DEMISSAO');
  assert.ok(ok(await chamar(RH, 'GET', '/api/rh/funcionarios')).some((x) => x.usuario_id === uid && x.motivo_desligamento === 'PEDIU_DEMISSAO'));
  // Desligamento que já aconteceu não se apaga no Editar: a volta é pelo Readmitir.
  falha(await salvar(uid, { desligamento: '' }), 400, /Readmitir/);

  // Antes da volta: um crédito no banco e férias aprovadas no período anterior.
  await db.query(`insert into rh_creditos (usuario_id, data, horas, tipo, motivo) values ($1, $2, 100, 'AJUSTE', 'Saldo do período anterior')`, [uid, diasAtras(100)]);
  await db.query(`insert into rh_pedidos (usuario_id, tipo, inicio, fim, estado) values ($1, 'FERIAS', $2, $3, 'APROVADO')`, [uid, diasAtras(200), diasAtras(186)]);
  // Login desativado pelo ADM enquanto a pessoa estava fora.
  await db.query('update usuarios set ativo = false where id = $1', [uid]);

  f = (await ficha(uid)).funcionario;
  const readmitir = (dados) => chamar(RH, 'POST', `/api/rh/funcionarios/${uid}/readmitir`, { versao: f.versao, ...dados });
  falha(await readmitir({}), 400, /Nova data de admissão/);
  falha(await readmitir({ admissao: diasAtras(61) }), 400, /depois do desligamento/);
  falha(await readmitir({ admissao: diasAtras(3), efetivacao: diasAtras(5) }), 400, /efetivação/);
  falha(await chamar(RH, 'POST', `/api/rh/funcionarios/${uid}/readmitir`, { versao: f.versao - 1, admissao: diasAtras(3) }), 409);
  const r = ok(await readmitir({ admissao: diasAtras(3), efetivacao: diasAtras(3), comentario: 'Volta para o LAVA.' }));
  assert.equal(r.login_desativado, true);

  const depois = await ficha(uid);
  f = depois.funcionario;
  assert.equal(f.desligamento, null);
  assert.equal(f.motivo_desligamento, '');
  assert.equal(f.admissao, diasAtras(3));
  assert.equal(f.efetivacao, diasAtras(3));
  assert.equal(f.banco_inicio, diasAtras(3));
  assert.equal(Number(f.credito_inicial_min), 0);
  assert.equal(depois.ficha.dados.obs_funcionario,
    `Usa óculos de proteção próprios.\nReadmitido(a) em ${br(diasAtras(3))}. Período anterior: ${br(diasAtras(400))} a ${br(diasAtras(60))} (pediu demissão). Volta para o LAVA.`);
  // Ativo de novo: não readmite duas vezes.
  falha(await chamar(RH, 'POST', `/api/rh/funcionarios/${uid}/readmitir`, { versao: f.versao, admissao: diasAtras(1) }), 400, /ativo/);
  // O ADM é avisado para reativar o login.
  const avisosAdm = ok(await chamar(ADM, 'GET', '/api/notificacoes'));
  assert.ok(avisosAdm.some((a) => /reative o login/.test(a.titulo)));

  // Banco e férias recomeçam: o crédito e as férias do período anterior não contam mais.
  await db.query('update usuarios set ativo = true where id = $1', [uid]);
  const eu = ok(await chamar(FUNC, 'GET', '/api/rh/eu'));
  assert.ok(eu.saldo <= 0, `saldo sem o crédito anterior (${eu.saldo})`);
  assert.equal(eu.pontos_ferias.usados, 0);
  const conferir = ok(await chamar(FUNC, 'POST', '/api/rh/pedidos/conferir', { tipo: 'FERIAS' }));
  assert.equal(conferir.ferias.usados, 0);
});
