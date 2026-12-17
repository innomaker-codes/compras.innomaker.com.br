import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_DRIVER = 'pglite'; process.env.PGLITE_DIR = 'memory://'; process.env.ROTINAS = 'off';
const { obterBanco } = await import('../src/db/index.js');
const { migrar } = await import('../src/db/migrate.js');
const { importarPedidosInformadosRh } = await import('../src/db/importar-rh-pedidos-informados.js');
let db, sequencia = 0;
before(async () => { await migrar({ silencioso: true }); db = await obterBanco(); });
after(async () => { await db.fechar(); });
async function montar() {
  const n = ++sequencia, nome = `Pessoa de teste ${n}`, email = `folga-${n}@teste.invalid`, matricula = String(n).padStart(3, '0');
  const uid = (await db.query('insert into usuarios (nome, email) values ($1, $2) returning id', [nome, email])).rows[0].id;
  await db.query('insert into rh_funcionarios (usuario_id, matricula) values ($1, $2)', [uid, matricula]);
  return { id: `FOL-20261216165739-${String(n).padStart(4, '0')}`, matricula, nome, email, tipo: 'FOLGA', estado: 'PENDENTE_RH',
    inicio: '2026-12-18', fim: '2026-12-18', horas: 3, solicitado_em: '2026-12-16T16:57:40-03:00',
    motivo: 'Ausência informada', periodos: [{ data: '2026-12-18', blocos: ['13:00', '13:30', '14:00', '14:30', '15:00', '15:30'] }] };
}
const ler = async (p) => (await db.query('select * from rh_pedidos where origem_legada = $1', [`google-rh:Solicitacoes:${p.id}`])).rows[0];

test('folga pendente de RH entra consolidada, sem débito, sem aprovação presumida e sem duplicar no reenvio', async () => {
  const p = await montar();
  assert.equal((await importarPedidosInformadosRh(db, [p])).novos, 1);
  assert.equal(await ler(p), undefined);
  await importarPedidosInformadosRh(db, [p], { aplicar: true });
  const antes = await ler(p);
  assert.equal(antes.estado, 'PENDENTE_RH'); assert.equal(antes.horas, 3);
  assert.equal(antes.gestor_id, null); assert.equal(antes.rh_aprovador_id, null);
  assert.deepEqual(antes.periodos, p.periodos); assert.match(antes.historico[0].acao, /aguardando RH/);
  assert.equal((await db.query('select count(*)::int as n from rh_creditos where pedido_id = $1', [antes.id])).rows[0].n, 0);
  assert.equal((await db.query('select count(*)::int as n from fila_emails')).rows[0].n, 0);
  await importarPedidosInformadosRh(db, [p], { aplicar: true });
  assert.deepEqual(await ler(p), antes);
});

test('não transforma gestor em aprovado nem regride um pedido já encaminhado pelo RH', async () => {
  const p = await montar(); await importarPedidosInformadosRh(db, [p], { aplicar: true });
  await db.query("update rh_pedidos set estado = 'PENDENTE_GESTOR' where id = $1", [(await ler(p)).id]);
  assert.equal((await importarPedidosInformadosRh(db, [p], { aplicar: true })).decididos_preservados, 1);
  assert.equal((await ler(p)).estado, 'PENDENTE_GESTOR');
});

test('pedido repetido no arquivo, identidade incorreta e total divergente interrompem sem gravar', async () => {
  const p = await montar();
  await assert.rejects(importarPedidosInformadosRh(db, [p, p], { aplicar: true }), /repetida/);
  await assert.rejects(importarPedidosInformadosRh(db, [{ ...p, email: 'outra@teste.invalid' }], { aplicar: true }), /identidade/);
  await assert.rejects(importarPedidosInformadosRh(db, [{ ...p, horas: 6 }], { aplicar: true }), /total/);
  assert.equal(await ler(p), undefined);
});

test('alterações feitas no sistema e horários diferentes não são sobrescritos pela carga', async () => {
  const p = await montar(); await importarPedidosInformadosRh(db, [p], { aplicar: true });
  const diferente = { ...p, periodos: [{ data: p.inicio, blocos: ['08:00', '08:30', '09:00', '09:30', '10:00', '10:30'] }] };
  await assert.rejects(importarPedidosInformadosRh(db, [diferente], { aplicar: true }), /horários divergem/);
  await db.query("update rh_pedidos set historico=historico || $2::jsonb where id=$1", [(await ler(p)).id, JSON.stringify([{ quem: 'RH no sistema', acao: 'Conferido manualmente' }])]);
  const antes = await ler(p);
  assert.equal((await importarPedidosInformadosRh(db, [{ ...p, observacao: 'Mudança da fonte' }], { aplicar: true })).decididos_preservados, 1);
  assert.deepEqual(await ler(p), antes);
});
