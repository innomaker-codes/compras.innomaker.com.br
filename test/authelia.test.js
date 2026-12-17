// Login como o vagas (AUTH_MODE=authelia): o app consulta o Authelia com o cookie de sessão.
// Um Authelia falso responde como o verdadeiro: 200 + Remote-* com sessão válida, 401 sem sessão.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const consultas = [];
const autheliaFalso = http.createServer((req, res) => {
  consultas.push({ url: req.url, original: req.headers['x-original-url'] });
  const cookie = req.headers.cookie || '';
  if (req.url === '/api/authz/auth-request' && cookie.includes('authelia_session=valido')) {
    res.setHeader('Remote-User', 'conceicao');
    // O Authelia envia UTF-8; o cabeçalho HTTP chega como latin1.
    res.setHeader('Remote-Name', Buffer.from('Conceição Lima', 'utf8').toString('latin1'));
    res.setHeader('Remote-Email', 'Conceicao@innomaker.com.br');
    res.setHeader('Remote-Groups', 'Grupo_Funcionarios,Grupo_Suprimentos');
    res.end(Buffer.from('ok'));
    return;
  }
  if (req.url === '/api/authz/auth-request' && cookie.includes('authelia_session=semgrupo')) {
    res.setHeader('Remote-Email', 'visitante@innomaker.com.br');
    res.setHeader('Remote-Groups', 'outros');
    res.end(Buffer.from('ok'));
    return;
  }
  if (cookie.includes('authelia_session=negado')) {
    res.statusCode = 403;
    res.end(Buffer.from('{"status":"Forbidden"}'));
    return;
  }
  res.statusCode = 401;
  res.end('{"status":"Unauthorized"}');
});
await new Promise((r) => autheliaFalso.listen(0, '127.0.0.1', r));

process.env.AUTH_MODE = 'authelia';
process.env.AUTHELIA_URL = `http://127.0.0.1:${autheliaFalso.address().port}`;
process.env.URL_BASE = 'https://compras.innomaker.com.br';
process.env.PGLITE_DIR = 'memory://';
process.env.DB_DRIVER = 'pglite';
process.env.ADMIN_EMAILS = '';
process.env.ROTINAS = 'off';
// Regressão: o .env do servidor ainda pode ter os nomes anteriores à renomeação.
process.env.GRUPO_FUNCIONARIOS = 'funcionarios';
process.env.GRUPO_SUPRIMENTOS = 'Compras_Suprimentos';

const { criarServidor } = await import('../src/server.js');

let base;
let servidor;

before(async () => {
  ({ server: servidor } = await criarServidor());
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
});
after(async () => {
  await new Promise((r) => servidor.close(r));
  await new Promise((r) => autheliaFalso.close(r));
});

const me = (headers = {}) => fetch(`${base}/api/me`, { headers: { Accept: 'application/json', ...headers } });

test('com sessão do Authelia a pessoa entra com nome, e-mail e grupos', async () => {
  const r = await me({ Cookie: 'authelia_session=valido' });
  assert.equal(r.status, 200);
  const { usuario } = await r.json();
  assert.equal(usuario.email, 'conceicao@innomaker.com.br');
  assert.equal(usuario.nome, 'Conceição Lima');
  assert.deepEqual(usuario.permissoes, ['solicitacao', 'minhas', 'suprimentos', 'estoque', 'consulta']);
  const c = consultas.find((x) => x.url === '/api/authz/auth-request');
  assert.equal(c.original, 'https://compras.innomaker.com.br/');
});

test('sem sessão responde 401 com o endereço de login do Authelia', async () => {
  const r = await me();
  assert.equal(r.status, 401);
  const corpo = await r.json();
  assert.equal(corpo.loginUrl, `${process.env.AUTHELIA_URL}/?rd=${encodeURIComponent('https://compras.innomaker.com.br/')}`);
  assert.equal((await me({ Cookie: 'authelia_session=expirado' })).status, 401);
});

test('cabeçalhos Remote-* enviados pelo navegador são ignorados', async () => {
  const r = await me({ 'Remote-Email': 'rebeca@innomaker.com.br', 'Remote-Groups': 'Grupo_Funcionarios,sac_admin' });
  assert.equal(r.status, 401);
});

test('sem o grupo funcionarios não entra', async () => {
  const r = await me({ Cookie: 'authelia_session=semgrupo' });
  assert.equal(r.status, 403);
  assert.match((await r.json()).erro, /Grupo_Funcionarios/);
});

test('/sair encerra a sessão no Authelia e volta para o sistema', async () => {
  const r = await fetch(`${base}/sair`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), `${process.env.AUTHELIA_URL}/logout?rd=${encodeURIComponent('https://compras.innomaker.com.br/')}`);
});

test('Authelia negando o acesso (403) não manda de volta ao login', async () => {
  const r = await me({ Cookie: 'authelia_session=negado' });
  assert.equal(r.status, 403);
  const corpo = await r.json();
  assert.equal(corpo.loginUrl, undefined);
  assert.match(corpo.erro, /não liberou o acesso/);
});
