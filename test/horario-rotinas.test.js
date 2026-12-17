import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.AUTH_MODE = 'dev'; process.env.DB_DRIVER = 'pglite';
process.env.PGLITE_DIR = 'memory://'; process.env.ROTINAS = 'off';
const { semear } = await import('../src/db/seed.js');
const { obterBanco } = await import('../src/db/index.js');
const { executarAgendadas } = await import('../src/lib/rotinas.js');
let db;
before(async () => { await semear(); db = await obterBanco(); });
beforeEach(async () => { await db.query('delete from rotinas'); await db.query("update configuracoes set valor = '9' where chave = 'lembrete_hora'"); });
after(async () => { await db.fechar(); });
const agenda = (lista) => Object.fromEntries(['lembretes', 'preventivas', 'engenharia', 'limpeza', 'pendencias_semana'].map((nome) => [nome, async () => { lista.push(nome); }]));

test('nenhuma rotina diária antes das 9h; todas às 9h e semanal na segunda, sem repetir', async () => {
  const lista = [], tarefas = agenda(lista);
  await executarAgendadas(db, tarefas, new Date('2026-12-14T08:59:00Z'));
  assert.deepEqual(lista, []);
  await executarAgendadas(db, tarefas, new Date('2026-12-14T09:00:00Z'));
  assert.deepEqual(lista, Object.keys(tarefas));
  await executarAgendadas(db, tarefas, new Date('2026-12-14T09:01:00Z'));
  assert.equal(lista.length, 5);
});

test('horário configurado no ADM vale para todas; semanal não executa fora da segunda', async () => {
  await db.query("update configuracoes set valor = '14' where chave = 'lembrete_hora'");
  const lista = [], tarefas = agenda(lista);
  await executarAgendadas(db, tarefas, new Date('2026-12-15T13:59:00Z')); assert.deepEqual(lista, []);
  await executarAgendadas(db, tarefas, new Date('2026-12-15T14:00:00Z'));
  assert.deepEqual(lista, ['lembretes', 'preventivas', 'engenharia', 'limpeza']);
});

test('falha em uma rotina não impede as demais nem marca a que falhou como executada', async () => {
  const lista = [], tarefas = agenda(lista); let primeira = true;
  tarefas.preventivas = async () => { if (primeira) { primeira = false; throw new Error('Falha simulada'); } lista.push('preventivas'); };
  await executarAgendadas(db, tarefas, new Date('2026-12-14T09:00:00Z'));
  assert.ok(!lista.includes('preventivas')); assert.equal(lista.length, 4);
  await executarAgendadas(db, tarefas, new Date('2026-12-14T09:01:00Z'));
  assert.equal(lista.length, 5); assert.equal(lista.at(-1), 'preventivas');
});
