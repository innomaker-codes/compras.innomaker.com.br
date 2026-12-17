import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.AUTH_MODE = 'dev';
process.env.DB_DRIVER = 'pglite';
process.env.PGLITE_DIR = 'memory://';
process.env.ROTINAS = 'off';
const { semear } = await import('../src/db/seed.js');
const { obterBanco } = await import('../src/db/index.js');
const { comLoteDeAvisos, notificar } = await import('../src/lib/avisos.js');
const { enviarLembretes, enviarPendenciasSemana } = await import('../src/lib/rotinas.js');
const { avisosEngenharia } = await import('../src/lib/engenharia-avisos.js');
const { enviarAvisosEmprestimos } = await import('../src/lib/emprestimos.js');
let db, gerente, solicitante, centro;

before(async () => {
  await semear(); db = await obterBanco();
  gerente = (await db.query("select * from usuarios where email = 'gerente.teste@innomaker.test'")).rows[0];
  solicitante = (await db.query("select * from usuarios where email = 'solicitante.teste@innomaker.test'")).rows[0];
  centro = (await db.query("select id from centros_custo where tipo = 'AREA' and nome = 'Manutenção'")).rows[0].id;
});
beforeEach(async () => {
  await db.query('delete from fila_emails');
  await db.query('delete from notificacoes');
  await db.query("update pedido_itens set estado = 'CANCELADO'");
  await db.query("update eng_tarefas set situacao = 'FEITO'");
  await db.query('update emprestimos_lava set devolvido_em = now()');
});
const emails = async (email) => (await db.query('select * from fila_emails where para = $1 order by id', [email])).rows;
async function pedido(usuarioId, nomes, estado) {
  const id = (await db.query(`insert into pedidos (codigo, centro_id, origem, solicitante_id)
    values ($1, $2, 'AREA', $3) returning id`, [`LOTE-${crypto.randomUUID()}`, centro, usuarioId])).rows[0].id;
  const desde = new Date(); let uteis = 0;
  while (uteis < 3) { desde.setUTCDate(desde.getUTCDate() - 1); if (![0, 6].includes(desde.getUTCDay())) uteis++; }
  for (const [i, nome] of nomes.entries()) await db.query(`insert into pedido_itens
    (pedido_id, seq, centro_id, tipo, categoria, nome, unidade, quantidade, estado, aguardando_desde)
    values ($1, $2, $3, 'AREA', 'Outros', $4, 'un', 1, $5, $6)`, [id, i + 1, centro, nome, estado, desde.toISOString()]);
  return id;
}

test('um e-mail por pessoa no lote, com links e somente os itens daquela pessoa; sino continua individual', async () => {
  await db.tx((q) => comLoteDeAvisos(q, 'Resumo diário', async (avisar) => {
    await avisar([gerente.id, gerente.id, solicitante.id], { titulo: 'Aviso comum', texto: 'Detalhes comuns', link: 'aprovacoes' });
    await avisar([gerente.id], { titulo: 'Só gerente', texto: 'Conteúdo reservado', link: 'minhas?tipo=pedidos' });
    await avisar([gerente.id, solicitante.id], { titulo: 'Só solicitante', link: 'minhas', excetoId: gerente.id });
  }));
  const g = await emails(gerente.email), s = await emails(solicitante.email);
  assert.equal(g.length, 1); assert.equal(s.length, 1);
  assert.match(g[0].assunto, /Resumo diário: 2 lembretes/);
  assert.match(g[0].texto, /Conteúdo reservado/);
  assert.match(g[0].texto, /\/#\/aprovacoes/);
  assert.match(g[0].texto, /\/#\/minhas\?tipo=pedidos/);
  assert.ok(!g[0].texto.includes('Só solicitante'));
  assert.ok(!s[0].texto.includes('Conteúdo reservado'));
  assert.equal((await db.query('select id from notificacoes')).rows.length, 4);
});

test('falha da rotina desfaz notificações e lote; nenhum e-mail parcial fica na fila', async () => {
  await assert.rejects(db.tx((q) => comLoteDeAvisos(q, 'Resumo diário', async (avisar) => {
    await avisar([gerente.id], { titulo: 'Primeiro item' });
    throw new Error('Falha antes de concluir');
  })), /Falha antes de concluir/);
  assert.equal((await emails(gerente.email)).length, 0);
  assert.equal((await db.query('select id from notificacoes')).rows.length, 0);
});

test('lote vazio, destinatário inativo e aviso sem e-mail não geram resumo; avisos imediatos mantêm o envio', async () => {
  const uid = (await db.query("insert into usuarios (email, nome, ativo) values ('inativo-lote@teste.invalid', 'Inativo', false) returning id")).rows[0].id;
  await db.tx((q) => comLoteDeAvisos(q, 'Resumo vazio', async (avisar) => {
    await avisar([uid], { titulo: 'Inativo não recebe' });
    await avisar([gerente.id], { titulo: 'Somente sino', email: false });
  }));
  assert.equal((await db.query('select id from fila_emails')).rows.length, 0);
  await db.tx((q) => notificar(q, [gerente.id], { titulo: 'Decisão imediata', link: 'aprovacoes' }));
  assert.match((await emails(gerente.email))[0].assunto, /Decisão imediata/);
});

test('rotina diária agrupa vários itens de aprovação no mesmo e-mail e mantém o intervalo de reenvio', async () => {
  const pid = await pedido(solicitante.id, ['Item diário A', 'Item diário B'], 'AGUARDANDO_NECESSIDADE');
  await enviarLembretes();
  const lote = await emails(gerente.email);
  assert.equal(lote.length, 1);
  assert.match(lote[0].assunto, /Lembretes de aprovação: 2 lembretes/);
  assert.match(lote[0].texto, /Item diário A/); assert.match(lote[0].texto, /Item diário B/);
  const itens = (await db.query('select lembretes from pedido_itens where pedido_id = $1', [pid])).rows;
  assert.ok(itens.every((i) => i.lembretes === 1));
  await enviarLembretes();
  assert.equal((await emails(gerente.email)).length, 1);
});

test('semanal reúne aprovação, correção e Suprimentos no mesmo e-mail de quem acumula papéis', async () => {
  await db.query("update usuarios set grupos = array_append(grupos, 'Grupo_Suprimentos') where id = $1", [gerente.id]);
  try {
    await pedido(solicitante.id, ['Aprovação semanal'], 'AGUARDANDO_NECESSIDADE');
    await pedido(gerente.id, ['Correção semanal'], 'CORRECAO_SOLICITACAO');
    await pedido(solicitante.id, ['Cotação semanal'], 'NAO_ENVIADO');
    await enviarPendenciasSemana();
    const lote = await emails(gerente.email);
    assert.equal(lote.length, 1);
    assert.match(lote[0].texto, /aguardam sua aprovação/);
    assert.match(lote[0].texto, /devolvidos para você corrigir/);
    assert.match(lote[0].texto, /Pendências da semana em Suprimentos/);
  } finally { await db.query('update usuarios set grupos = $2 where id = $1', [gerente.id, gerente.grupos]); }
});

test('Engenharia reúne tarefas atrasadas por destinatário e não repete o lote sem mudança das datas', async () => {
  for (const nome of ['Tarefa lote A', 'Tarefa lote B']) await db.query(`insert into eng_tarefas
    (centro_id, nome, fim, responsavel_id) values ($1, $2, current_date - 2, $3)`, [centro, nome, solicitante.id]);
  await avisosEngenharia(db);
  for (const email of [gerente.email, solicitante.email]) {
    const lote = await emails(email);
    assert.equal(lote.length, 1);
    assert.match(lote[0].texto, /Tarefa lote A/); assert.match(lote[0].texto, /Tarefa lote B/);
  }
  await avisosEngenharia(db);
  assert.equal((await emails(solicitante.email)).length, 1);
});

test('empréstimos atrasados são reunidos por pessoa na rodada, sem perder os marcadores de aviso', async () => {
  for (const codigo of ['LAVA-LOTE-A', 'LAVA-LOTE-B']) await db.query(`insert into emprestimos_lava
    (codigo, usuario_id, prazo_horas, prazo_em) values ($1, $2, 2, now() - interval '1 minute')`, [codigo, solicitante.id]);
  await enviarAvisosEmprestimos();
  const lote = await emails(solicitante.email);
  assert.equal(lote.length, 1);
  assert.match(lote[0].texto, /LAVA-LOTE-A/); assert.match(lote[0].texto, /LAVA-LOTE-B/);
  await enviarAvisosEmprestimos();
  assert.equal((await emails(solicitante.email)).length, 1);
});

test('antes do horário diário adia as cobranças LAVA, preservando o aviso de devolução próxima', async () => {
  await db.query(`insert into emprestimos_lava (codigo, usuario_id, prazo_horas, prazo_em)
    values ('LAVA-ATRASO-HORARIO', $1, 2, now() - interval '1 hour'),
           ('LAVA-PROXIMO-HORARIO', $1, 2, now() + interval '20 minutes')`, [solicitante.id]);
  await enviarAvisosEmprestimos({ incluirAtrasados: false });
  const antes = await emails(solicitante.email);
  assert.equal(antes.length, 1);
  assert.ok(antes[0].texto.includes('LAVA-PROXIMO-HORARIO'));
  assert.ok(!antes[0].texto.includes('LAVA-ATRASO-HORARIO'));
  await enviarAvisosEmprestimos({ incluirAtrasados: true });
  const depois = await emails(solicitante.email);
  assert.equal(depois.length, 2);
  assert.ok(depois[1].texto.includes('LAVA-ATRASO-HORARIO'));
});
