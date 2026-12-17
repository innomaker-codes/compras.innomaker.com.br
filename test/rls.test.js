// RLS: as políticas do banco valem mesmo que uma rota esqueça de conferir a permissão.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.AUTH_MODE = 'dev';
process.env.PGLITE_DIR = 'memory://';
process.env.DB_DRIVER = 'pglite';
process.env.ROTINAS = 'off';

const { migrar } = await import('../src/db/migrate.js');
const { obterBanco, comoUsuario } = await import('../src/db/index.js');

let db;
let ana;
let bia;
let adm;

const como = (usuarioId, areas, fn) => comoUsuario({ usuarioId, areas }, fn);

before(async () => {
  await migrar({ silencioso: true });
  db = await obterBanco();
  const criar = async (email) => (await db.query(
    `insert into usuarios (email, nome, grupos) values ($1, $1, '{Grupo_Funcionarios}') returning id`, [email],
  )).rows[0].id;
  ana = await criar('ana@innomaker.com.br');
  bia = await criar('bia@innomaker.com.br');
  adm = await criar('adm@innomaker.com.br');
  await db.query(`insert into notificacoes (usuario_id, titulo, texto, link) values ($1, 'Para Ana', '', ''), ($2, 'Para Bia', '', '')`, [ana, bia]);
  await db.query(`insert into fila_emails (para, assunto, texto) values ('x@innomaker.com.br', 'teste', 'teste')`);
  await db.query(`insert into documentos (tipo, nome, mime, tamanho, caminho, sha256, enviado_por)
    values ('OUTRO', 'da-bia.pdf', 'application/pdf', 1, 'x', 'x', $1)`, [bia]);
});

test('dentro da requisição o banco usa o papel limitado, não o superusuário', async () => {
  const r = await como(ana, ['solicitacao', 'minhas'], () => db.query('select current_user as u'));
  assert.equal(r.rows[0].u, 'compras_app');
});

test('cada pessoa só vê as próprias notificações', async () => {
  const r = await como(ana, ['solicitacao', 'minhas'], () => db.query('select titulo from notificacoes'));
  assert.deepEqual(r.rows.map((x) => x.titulo), ['Para Ana']);
  const u = await como(ana, ['solicitacao', 'minhas'], () => db.query('update notificacoes set lida = true'));
  assert.equal(u.rowCount, 1);
});

test('fila de e-mails: só o ADM lê, mas qualquer ação enfileira', async () => {
  const comum = await como(ana, ['solicitacao', 'minhas'], () => db.query('select count(*)::int as n from fila_emails'));
  assert.equal(comum.rows[0].n, 0);
  const deAdm = await como(adm, ['solicitacao', 'minhas', 'adm'], () => db.query('select count(*)::int as n from fila_emails'));
  assert.equal(deAdm.rows[0].n, 1);
  await como(ana, ['solicitacao', 'minhas'], () => db.query(`insert into fila_emails (para, assunto, texto) values ('y@innomaker.com.br', 'a', 'b')`));
});

test('anexo de outra pessoa fica invisível para quem não participa', async () => {
  const r = await como(ana, ['solicitacao', 'minhas'], () => db.query('select nome from documentos'));
  assert.equal(r.rows.length, 0);
  const dono = await como(bia, ['solicitacao', 'minhas'], () => db.query('select nome from documentos'));
  assert.equal(dono.rows.length, 1);
  const fin = await como(ana, ['solicitacao', 'minhas', 'financeiro'], () => db.query('select nome from documentos'));
  assert.equal(fin.rows.length, 1);
});

test('cadastros só são gravados pela área dona', async () => {
  await assert.rejects(
    como(ana, ['solicitacao', 'minhas'], () => db.query(`insert into fornecedores (nome) values ('Fornecedor X')`)),
    /row-level security/,
  );
  await assert.rejects(
    como(ana, ['solicitacao', 'minhas', 'financeiro'], () => db.query(`insert into configuracoes (chave, valor) values ('x', '"y"')`)),
    /row-level security/,
  );
  const semEfeito = await como(ana, ['solicitacao', 'minhas'], () => db.query(`update usuarios set permissoes = '{adm}' where id = $1`, [ana]));
  assert.equal(semEfeito.rowCount, 0);
});

test('ninguém altera nem apaga o histórico de auditoria', async () => {
  await db.query(`insert into auditoria (usuario_id, entidade, entidade_id, acao) values ($1, 'teste', '1', 'x')`, [ana]);
  const r = await como(adm, ['adm'], () => db.query('delete from auditoria'));
  assert.equal(r.rowCount, 0);
});

test('sem identidade, o papel limitado não vê nada', async () => {
  const r = await db.tx(async (q) => {
    await q.exec('set local role compras_app');
    return q.query('select count(*)::int as n from usuarios');
  });
  assert.equal(r.rows[0].n, 0);
});
