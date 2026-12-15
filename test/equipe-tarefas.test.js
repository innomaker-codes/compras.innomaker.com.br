// Decisões de 15/12/2026: equipe dos projetos e dos departamentos com voucher (o Gerente ou o Diretor inclui
// sem o grupo do login), Disponibilidade só das equipes de quem cuida, tarefa pessoal (só a dona vê),
// prazo pelo calendário, checklist e o calendário por intervalo de datas.
// Rodam num banco em memória, sem tocar nos seus dados.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.AUTH_MODE = 'dev';
process.env.DB_DRIVER = 'pglite';
process.env.PGLITE_DIR = 'memory://';
process.env.ADMIN_EMAILS = 'rebecacarvalho.innomaker@gmail.com';
process.env.ROTINAS = 'off';

const { criarServidor } = await import('../src/server.js');
const { semear } = await import('../src/db/seed.js');
const { obterBanco } = await import('../src/db/index.js');
const { garantirFuncionarios } = await import('../src/lib/rh-funcionarios.js');

const P = {
  adm: 'rebecacarvalho.innomaker@gmail.com', gerente: 'gerente.teste@innomaker.test', diretora: 'diretora.teste@innomaker.test',
  func: 'solicitante.teste@innomaker.test', sup: 'suprimentos.teste@innomaker.test', est: 'estoque.teste@innomaker.test',
  tec: 'tecnico.teste@innomaker.test',
};
let server;
let base;
let lava;

async function chamar(quem, metodo, url, dados) {
  const headers = { Cookie: `dev_email=${quem}`, Accept: 'application/json' };
  if (metodo !== 'GET') Object.assign(headers, { 'Content-Type': 'application/json', 'X-Request-Id': crypto.randomUUID() });
  const r = await fetch(base + url, { method: metodo, headers, body: metodo === 'GET' ? undefined : JSON.stringify(dados || {}) });
  const tipo = r.headers.get('content-type') || '';
  return { status: r.status, corpo: tipo.includes('json') ? await r.json() : await r.text() };
}
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.corpo)); return r.corpo; };
const idDe = async (email) => ok(await chamar(email, 'GET', '/api/me')).usuario.id;
const avisos = async (email) => ok(await chamar(email, 'GET', '/api/notificacoes'));

before(async () => {
  await semear();
  ({ server } = await criarServidor());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const email of Object.values(P)) await idDe(email);
  await garantirFuncionarios(await obterBanco());
  lava = ok(await chamar(P.gerente, 'GET', '/api/eng/projetos')).find((p) => p.nome === 'LAVA');
});
after(async () => { await new Promise((r) => server.close(r)); await (await obterBanco()).fechar(); });

test('Equipe do projeto: o Gerente inclui sem o grupo do login; a pessoa vê o projeto, sem os números', async () => {
  const estId = await idDe(P.est);
  const funcId = await idDe(P.func);
  const equipe = `/api/projetos/${lava.id}/equipe`;
  assert.equal((await chamar(P.est, 'GET', `/api/eng/projetos/${lava.id}`)).status, 403);
  assert.ok(!ok(await chamar(P.est, 'GET', '/api/projetos')).some((p) => p.id === lava.id));
  // Só o Gerente, o Diretor e o ADM mudam a equipe.
  assert.equal((await chamar(P.func, 'POST', equipe, { usuario_id: estId })).status, 403);
  ok(await chamar(P.gerente, 'POST', equipe, { usuario_id: estId }), 201);
  assert.equal((await chamar(P.diretora, 'POST', equipe, { usuario_id: estId })).status, 400); // já está
  const eq = ok(await chamar(P.gerente, 'GET', equipe));
  assert.equal(eq.pode_editar, true);
  assert.equal(eq.ve_disponibilidade, true);
  assert.ok(eq.membros.some((m) => m.usuario_id === estId && m.origem === 'EQUIPE'));
  assert.ok(eq.membros.some((m) => m.usuario_id === funcId && m.origem === 'GRUPO'));
  assert.ok((await avisos(P.est)).some((a) => a.titulo.includes('equipe de LAVA')));
  // Na equipe: vê o cronograma e o projeto (como o grupo do projeto), sem teto, realizado e orçado.
  ok(await chamar(P.est, 'GET', `/api/eng/projetos/${lava.id}`));
  const visto = ok(await chamar(P.est, 'GET', '/api/projetos')).find((p) => p.id === lava.id);
  assert.ok(visto);
  assert.equal(visto.realizado ?? null, null);
  assert.equal(visto.teto ?? null, null);
  const daPessoa = ok(await chamar(P.est, 'GET', equipe));
  assert.equal(daPessoa.pode_editar, false);
  assert.equal(daPessoa.ve_disponibilidade, false);
  // Quem vem do grupo do login sai pelo login; quem foi incluído sai por aqui.
  assert.equal((await chamar(P.gerente, 'DELETE', `${equipe}/${funcId}`, {})).status, 400);
  ok(await chamar(P.gerente, 'DELETE', `${equipe}/${estId}`, {}));
  assert.equal((await chamar(P.est, 'GET', `/api/eng/projetos/${lava.id}`)).status, 403);
  assert.ok(!ok(await chamar(P.gerente, 'GET', equipe)).membros.some((m) => m.usuario_id === estId));
});

test('Departamento com voucher: aparece em Projetos (cronograma e equipe); a equipe é só quem foi incluído', async () => {
  const db = await obterBanco();
  const mkt = (await db.query("select id from centros_custo where nome = 'Marketing'")).rows[0];
  await db.query('update centros_custo set departamento = true where id = $1', [mkt.id]);
  assert.ok(!ok(await chamar(P.gerente, 'GET', '/api/eng/projetos')).some((c) => c.id === mkt.id));
  await db.query("insert into vouchers (centro_id, saldo_inicial, inicio) values ($1, 1000, date_trunc('month', now()))", [mkt.id]);
  const dep = ok(await chamar(P.gerente, 'GET', '/api/eng/projetos')).find((c) => c.id === mkt.id);
  assert.ok(dep);
  assert.equal(dep.departamento_voucher, true);
  assert.equal(ok(await chamar(P.gerente, 'GET', `/api/eng/projetos/${mkt.id}`)).projeto.departamento_voucher, true);
  const eq = ok(await chamar(P.gerente, 'GET', `/api/projetos/${mkt.id}/equipe`));
  assert.equal(eq.centro.departamento_voucher, true);
  assert.equal(eq.membros.length, 0);
  const tecId = await idDe(P.tec);
  assert.ok(!ok(await chamar(P.tec, 'GET', '/api/eng/projetos')).some((c) => c.id === mkt.id));
  ok(await chamar(P.gerente, 'POST', `/api/projetos/${mkt.id}/equipe`, { usuario_id: tecId }), 201);
  assert.ok(ok(await chamar(P.tec, 'GET', '/api/eng/projetos')).some((c) => c.id === mkt.id));
  ok(await chamar(P.gerente, 'DELETE', `/api/projetos/${mkt.id}/equipe/${tecId}`, {}));
});

test('Disponibilidade: o Gerente vê só as equipes dos seus centros; a aba do projeto, só a equipe dele', async () => {
  const funcId = await idDe(P.func);
  const supId = await idDe(P.sup);
  const estId = await idDe(P.est);
  assert.equal(ok(await chamar(P.gerente, 'GET', '/api/painel')).papeis.disponibilidade, true);
  assert.equal(ok(await chamar(P.func, 'GET', '/api/painel')).papeis.disponibilidade, false);
  assert.equal((await chamar(P.func, 'GET', '/api/rh/disponibilidade')).status, 403);
  assert.equal((await chamar(P.func, 'GET', `/api/rh/disponibilidade?centro=${lava.id}`)).status, 403);
  const doGerente = ok(await chamar(P.gerente, 'GET', '/api/rh/disponibilidade')).pessoas.map((p) => p.id);
  assert.ok(doGerente.includes(funcId)); // grupo do login do LAVA
  assert.ok(!doGerente.includes(supId)); // não está em equipe nenhuma
  assert.ok(ok(await chamar(P.adm, 'GET', '/api/rh/disponibilidade')).pessoas.some((p) => p.id === supId));
  ok(await chamar(P.gerente, 'POST', `/api/projetos/${lava.id}/equipe`, { usuario_id: estId }), 201);
  const doLava = ok(await chamar(P.gerente, 'GET', `/api/rh/disponibilidade?centro=${lava.id}`));
  assert.equal(doLava.centro.id, lava.id);
  assert.deepEqual(doLava.pessoas.map((p) => p.id).sort(), [funcId, estId].sort());
  assert.ok(doLava.pessoas.every((p) => p.projetos.includes(lava.id)));
  ok(await chamar(P.gerente, 'DELETE', `/api/projetos/${lava.id}/equipe/${estId}`, {}));
});

test('Tarefa pessoal: qualquer pessoa cria; só a dona vê (nem o ADM); sem conversa nem conferência', async () => {
  const t = ok(await chamar(P.func, 'POST', '/api/tarefas', { titulo: 'Organizar a bancada', prazo: '2030-02-01' }), 201);
  assert.equal(t.pessoal, true);
  const url = `/api/tarefas/avulsa/${t.id}`;
  assert.equal((await chamar(P.adm, 'GET', url)).status, 403);
  assert.equal((await chamar(P.gerente, 'GET', url)).status, 403);
  let d = ok(await chamar(P.func, 'GET', url));
  assert.equal(d.pessoal, true);
  assert.equal(d.papeis.conversa, false);
  assert.equal(d.papeis.prazo, true);
  assert.equal(d.papeis.edita, true);
  assert.equal((await chamar(P.func, 'POST', `${url}/mensagens`, { texto: 'Oi' })).status, 400);
  assert.ok(ok(await chamar(P.func, 'GET', '/api/tarefas?escopo=comigo')).itens.some((x) => x.tipo === 'avulsa' && x.id === t.id && x.pessoal));
  assert.ok(!ok(await chamar(P.func, 'GET', '/api/tarefas?escopo=passei')).itens.some((x) => x.tipo === 'avulsa' && x.id === t.id));
  // Prazo pelo calendário (arrastar): a dona muda.
  ok(await chamar(P.func, 'POST', `${url}/prazo`, { prazo: '2030-02-05', versao: d.versao }));
  const cal = ok(await chamar(P.func, 'GET', '/api/calendario/geral?de=2030-02-01&ate=2030-02-28'));
  const ev = cal.eventos.find((e) => e.tarefa === `avulsa-${t.id}`);
  assert.ok(ev);
  assert.equal(ev.data, '2030-02-05');
  assert.equal(ev.tipo, 'TAREFA_PESSOAL');
  assert.equal(ev.arrasta, true);
  assert.ok(!ok(await chamar(P.adm, 'GET', '/api/calendario/geral?de=2030-02-01&ate=2030-02-28')).eventos.some((e) => e.tarefa === `avulsa-${t.id}`));
  // Concluir: sem conferência; o comentário vira anotação; nenhuma mensagem.
  d = ok(await chamar(P.func, 'GET', url));
  const fim = ok(await chamar(P.func, 'POST', `${url}/andamento`, { acao: 'concluir', comentario: 'Bancada pronta', versao: d.versao }));
  assert.equal(fim.conferencia ?? null, null);
  d = ok(await chamar(P.func, 'GET', url));
  assert.equal(d.situacao, 'FEITO');
  assert.ok(d.anotacoes.some((a) => a.texto === 'Bancada pronta'));
  assert.equal(d.mensagens.length, 0);
  // Cancelar a pessoal não pede motivo.
  const outra = ok(await chamar(P.func, 'POST', '/api/tarefas', { titulo: 'Rascunho' }), 201);
  const o = ok(await chamar(P.func, 'GET', `/api/tarefas/avulsa/${outra.id}`));
  ok(await chamar(P.func, 'POST', `/api/tarefas/avulsa/${outra.id}/cancelar`, { versao: o.versao }));
});

test('Prazo pelo calendário: quem passou a tarefa muda e a pessoa é avisada; quem recebeu não', async () => {
  const funcId = await idDe(P.func);
  const t = ok(await chamar(P.gerente, 'POST', '/api/tarefas', { titulo: 'Contar os cabos', responsavel_id: funcId, prazo: '2030-03-10' }), 201);
  const url = `/api/tarefas/avulsa/${t.id}`;
  let d = ok(await chamar(P.func, 'GET', url));
  assert.equal(d.papeis.prazo, false);
  assert.equal((await chamar(P.func, 'POST', `${url}/prazo`, { prazo: '2030-03-12', versao: d.versao })).status, 403);
  d = ok(await chamar(P.gerente, 'GET', url));
  ok(await chamar(P.gerente, 'POST', `${url}/prazo`, { prazo: '2030-03-12', versao: d.versao }));
  assert.ok((await avisos(P.func)).some((a) => a.titulo.includes('Novo prazo') && a.titulo.includes('Contar os cabos')));
  const doFunc = ok(await chamar(P.func, 'GET', '/api/calendario/geral?de=2030-03-01&ate=2030-03-31')).eventos.find((e) => e.tarefa === `avulsa-${t.id}`);
  assert.equal(doFunc.data, '2030-03-12');
  assert.equal(doFunc.arrasta, false);
  assert.equal(ok(await chamar(P.gerente, 'GET', '/api/calendario/geral?de=2030-03-01&ate=2030-03-31')).eventos.find((e) => e.tarefa === `avulsa-${t.id}`).arrasta, true);
  // Intervalo grande demais: volta ao mês (o calendário pede no máximo 62 dias).
  const r = ok(await chamar(P.func, 'GET', '/api/calendario/geral?de=2030-01-01&ate=2030-06-30'));
  assert.match(r.mes, /^\d{4}-\d{2}$/);
  assert.ok(!r.eventos.some((e) => e.tarefa === `avulsa-${t.id}`) || r.mes === '2030-03');
  // Tarefa do cronograma: aparece do início ao fim e não arrasta.
  const eng = ok(await chamar(P.gerente, 'POST', `/api/eng/projetos/${lava.id}/tarefas`, { nome: 'Montar o painel', duracao: 3, responsavel_id: funcId }), 201);
  const crono = ok(await chamar(P.gerente, 'GET', `/api/eng/projetos/${lava.id}`)).tarefas.find((x) => x.id === eng.id);
  const doCrono = ok(await chamar(P.func, 'GET', `/api/calendario/geral?de=${crono.inicio}&ate=${crono.fim}`)).eventos.find((e) => e.tarefa === `eng-${eng.id}`);
  assert.ok(doCrono);
  assert.equal(doCrono.data, crono.fim);
  assert.ok(!doCrono.arrasta);
});

test('Checklist: quem recebeu e quem passou marcam, incluem, reordenam e tiram; outra pessoa não', async () => {
  const funcId = await idDe(P.func);
  const t = ok(await chamar(P.gerente, 'POST', '/api/tarefas', { titulo: 'Preparar a visita', responsavel_id: funcId }), 201);
  const url = `/api/tarefas/avulsa/${t.id}`;
  const a = ok(await chamar(P.func, 'POST', `${url}/itens`, { texto: 'Separar os EPIs' }), 201);
  const b = ok(await chamar(P.gerente, 'POST', `${url}/itens`, { texto: 'Avisar a portaria' }), 201);
  assert.equal((await chamar(P.sup, 'POST', `${url}/itens`, { texto: 'Intruso' })).status, 403);
  assert.equal((await chamar(P.sup, 'PUT', `/api/tarefas/itens/${a.id}`, { feito: true })).status, 403);
  ok(await chamar(P.func, 'PUT', `/api/tarefas/itens/${a.id}`, { feito: true }));
  const naLista = ok(await chamar(P.func, 'GET', '/api/tarefas?escopo=comigo')).itens.find((x) => x.tipo === 'avulsa' && x.id === t.id);
  assert.equal(naLista.itens_total, 2);
  assert.equal(naLista.itens_feitos, 1);
  ok(await chamar(P.func, 'PUT', `${url}/itens/ordem`, { ids: [b.id, a.id] }));
  assert.deepEqual(ok(await chamar(P.gerente, 'GET', url)).itens.map((i) => i.id), [b.id, a.id]);
  assert.equal((await chamar(P.func, 'PUT', `${url}/itens/ordem`, { ids: [a.id] })).status, 400);
  ok(await chamar(P.gerente, 'DELETE', `/api/tarefas/itens/${b.id}`, {}));
  const d = ok(await chamar(P.func, 'GET', url));
  assert.deepEqual(d.itens.map((i) => [i.texto, i.feito]), [['Separar os EPIs', true]]);
  assert.equal(d.papeis.itens, true);
});
