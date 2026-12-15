// Decisões de 09/12/2026: aba Tarefas (avulsas e do cronograma, com anotações, conversa e conferência),
// ausências da equipe no cronograma (o Gerente decide se as datas mudam) e chegada acima do comprado.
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

const P = {
  adm: 'rebecacarvalho.innomaker@gmail.com', gerente: 'gerente.teste@innomaker.test', diretora: 'diretora.teste@innomaker.test',
  func: 'solicitante.teste@innomaker.test', sup: 'suprimentos.teste@innomaker.test', est: 'estoque.teste@innomaker.test',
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
const tarefaNoCronograma = async (quem, tid) => ok(await chamar(quem, 'GET', `/api/eng/projetos/${lava.id}`)).tarefas.find((t) => t.id === tid);

before(async () => {
  await semear();
  ({ server } = await criarServidor());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  lava = ok(await chamar(P.gerente, 'GET', '/api/eng/projetos')).find((p) => p.nome === 'LAVA');
});
after(async () => { await new Promise((r) => server.close(r)); await (await obterBanco()).fechar(); });

test('Tarefa avulsa: quem cuida de área passa, quem recebeu anota e conversa, conclui e quem passou confere', async () => {
  const funcId = await idDe(P.func);
  const gerenteId = await idDe(P.gerente);
  // Só quem cuida de área ou projeto (e o ADM) passa tarefa. Para si mesmo, desde 15/12/2026, é tarefa pessoal.
  assert.equal((await chamar(P.func, 'POST', '/api/tarefas', { titulo: 'X', responsavel_id: gerenteId })).status, 403);
  assert.equal(ok(await chamar(P.gerente, 'POST', '/api/tarefas', { titulo: 'X', responsavel_id: gerenteId }), 201).pessoal, true);
  const nova = ok(await chamar(P.gerente, 'POST', '/api/tarefas', { titulo: 'Levantar as medidas da bancada', responsavel_id: funcId, prazo: '2030-01-10' }), 201);
  const url = `/api/tarefas/avulsa/${nova.id}`;
  assert.ok((await avisos(P.func)).some((a) => a.titulo.toLowerCase().includes('levantar as medidas da bancada')));
  assert.ok(ok(await chamar(P.func, 'GET', '/api/tarefas?escopo=comigo')).itens.some((x) => x.tipo === 'avulsa' && x.id === nova.id));
  assert.ok(ok(await chamar(P.gerente, 'GET', '/api/tarefas?escopo=passei')).itens.some((x) => x.id === nova.id));
  // Outra pessoa não vê.
  assert.equal((await chamar(P.sup, 'GET', url)).status, 403);
  // Anotações: só quem recebeu escreve; quem passou também lê. A conversa avisa a outra ponta.
  assert.equal((await chamar(P.gerente, 'POST', `${url}/anotacoes`, { texto: 'Nota do gerente' })).status, 403);
  const nota = ok(await chamar(P.func, 'POST', `${url}/anotacoes`, { texto: 'Bancada 2 está sem acesso' }), 201);
  assert.ok(ok(await chamar(P.gerente, 'GET', url)).anotacoes.some((a) => a.texto === 'Bancada 2 está sem acesso'));
  assert.equal((await chamar(P.gerente, 'DELETE', `/api/tarefas/anotacoes/${nota.id}`, {})).status, 403);
  ok(await chamar(P.func, 'POST', `${url}/mensagens`, { texto: 'Posso medir só amanhã?' }), 201);
  assert.ok((await avisos(P.gerente)).some((a) => a.texto.includes('Posso medir só amanhã?')));
  // Começa, conclui: fica esperando a conferência de quem passou.
  let t = ok(await chamar(P.func, 'GET', url));
  ok(await chamar(P.func, 'POST', `${url}/andamento`, { acao: 'comecar', versao: t.versao }));
  t = ok(await chamar(P.func, 'GET', url));
  const fim = ok(await chamar(P.func, 'POST', `${url}/andamento`, { acao: 'concluir', comentario: 'Medidas na pasta do projeto', versao: t.versao }));
  assert.equal(fim.conferencia, 'PENDENTE');
  assert.ok((await avisos(P.gerente)).some((a) => a.titulo.toLowerCase().includes('concluiu a tarefa')));
  assert.ok(ok(await chamar(P.gerente, 'GET', '/api/tarefas?escopo=conferir')).itens.some((x) => x.id === nova.id));
  // Quem recebeu não confere a própria tarefa; devolver pede o que falta.
  t = ok(await chamar(P.gerente, 'GET', url));
  assert.equal((await chamar(P.func, 'POST', `${url}/conferir`, { aprovar: true, versao: t.versao })).status, 403);
  assert.equal((await chamar(P.gerente, 'POST', `${url}/conferir`, { aprovar: false, versao: t.versao })).status, 400);
  assert.equal(ok(await chamar(P.gerente, 'POST', `${url}/conferir`, { aprovar: true, versao: t.versao })).conferencia, 'CONFERIDA');
  assert.ok((await avisos(P.func)).some((a) => a.titulo.toLowerCase().includes('tarefa conferida')));
  assert.ok(ok(await chamar(P.func, 'GET', '/api/tarefas?escopo=concluidas')).itens.some((x) => x.id === nova.id));
});

test('Tarefa do cronograma: o responsável conclui, o Gerente devolve com motivo e depois confere', async () => {
  const funcId = await idDe(P.func);
  const criada = ok(await chamar(P.gerente, 'POST', `/api/eng/projetos/${lava.id}/tarefas`, { nome: 'Desenho do quadro', duracao: 2, responsavel_id: funcId }), 201);
  const url = `/api/tarefas/eng/${criada.id}`;
  let t = ok(await chamar(P.func, 'GET', url));
  assert.equal(ok(await chamar(P.func, 'POST', `${url}/andamento`, { acao: 'concluir', versao: t.versao })).conferencia, 'PENDENTE');
  assert.equal((await tarefaNoCronograma(P.gerente, criada.id)).conferencia, 'PENDENTE');
  t = ok(await chamar(P.gerente, 'GET', url));
  ok(await chamar(P.gerente, 'POST', `${url}/conferir`, { aprovar: false, motivo: 'Falta a legenda', versao: t.versao }));
  const devolvida = await tarefaNoCronograma(P.gerente, criada.id);
  assert.equal(devolvida.conferencia, 'DEVOLVIDA');
  assert.equal(devolvida.situacao, 'FAZENDO');
  assert.ok((await avisos(P.func)).some((a) => a.titulo.toLowerCase().includes('tarefa devolvida') && a.texto.includes('Falta a legenda')));
  // A conversa da tarefa é a mesma dos comentários do cronograma.
  assert.ok(ok(await chamar(P.func, 'GET', url)).mensagens.some((m) => m.texto.includes('Falta a legenda')));
  t = ok(await chamar(P.func, 'GET', url));
  ok(await chamar(P.func, 'POST', `${url}/andamento`, { acao: 'concluir', versao: t.versao }));
  t = ok(await chamar(P.gerente, 'GET', url));
  ok(await chamar(P.gerente, 'POST', `${url}/conferir`, { aprovar: true, versao: t.versao }));
  assert.equal((await tarefaNoCronograma(P.func, criada.id)).conferencia, 'CONFERIDA');
});

test('Ausência no cronograma: aparece como aviso; o Gerente muda as datas, desfaz; a pessoa não decide a própria', async () => {
  const db = await obterBanco();
  const funcId = await idDe(P.func);
  const criada = ok(await chamar(P.gerente, 'POST', `/api/eng/projetos/${lava.id}/tarefas`, { nome: 'Montagem do painel', duracao: 5, responsavel_id: funcId }), 201);
  const antes = await tarefaNoCronograma(P.gerente, criada.id);
  // Férias aprovadas no RH que cruzam a tarefa (gravadas direto: o fluxo do RH tem teste próprio).
  await db.query(`insert into rh_funcionarios (usuario_id) values ($1) on conflict do nothing`, [funcId]);
  const ped = (await db.query(
    `insert into rh_pedidos (usuario_id, tipo, inicio, fim, estado) values ($1, 'FERIAS', $2::date, $2::date + 2, 'APROVADO') returning id`,
    [funcId, antes.inicio],
  )).rows[0];
  // Sem decisão: só aviso, as datas não mudam.
  const c = ok(await chamar(P.gerente, 'GET', `/api/eng/projetos/${lava.id}`));
  const aus = c.ausencias.find((a) => a.pedido_id === ped.id);
  assert.equal(aus.estado, 'PENDENTE');
  assert.equal(aus.tipo, 'Férias');
  assert.equal(aus.decide, true);
  assert.equal(c.tarefas.find((t) => t.id === criada.id).fim, antes.fim);
  assert.ok(ok(await chamar(P.gerente, 'GET', '/api/painel')).pendencias.ausencias_cronograma >= 1);
  // A equipe vê a ausência sem o motivo e não decide nem abre o painel.
  const daEquipe = ok(await chamar(P.func, 'GET', `/api/eng/projetos/${lava.id}`)).ausencias.find((a) => a.pedido_id === ped.id);
  assert.equal(daEquipe.tipo, 'Ausente');
  assert.equal(daEquipe.decide, false);
  assert.equal((await chamar(P.func, 'GET', `/api/eng/projetos/${lava.id}/ausencias`)).status, 403);
  assert.equal((await chamar(P.func, 'POST', `/api/eng/projetos/${lava.id}/ausencias/${ped.id}`, { aplicar: true })).status, 403);
  // O painel mostra o que mudaria.
  const lista = ok(await chamar(P.gerente, 'GET', `/api/eng/projetos/${lava.id}/ausencias`));
  const mud = lista.find((a) => a.pedido_id === ped.id).mudancas.find((m) => m.id === criada.id);
  assert.ok(mud && mud.fim > mud.fim_antes, 'a tarefa termina depois');
  // Mudar as datas: a tarefa passa a terminar depois e quem está ausente é avisado.
  assert.equal(ok(await chamar(P.gerente, 'POST', `/api/eng/projetos/${lava.id}/ausencias/${ped.id}`, { aplicar: true, motivo: 'Férias combinadas' })).estado, 'APLICADA');
  assert.equal((await tarefaNoCronograma(P.gerente, criada.id)).fim, mud.fim);
  assert.ok((await avisos(P.func)).some((a) => a.titulo.toLowerCase().includes('ajustadas pela sua ausência')));
  // Desfazer: as datas voltam e a ausência fica só como aviso.
  assert.equal(ok(await chamar(P.gerente, 'POST', `/api/eng/projetos/${lava.id}/ausencias/${ped.id}`, { aplicar: false })).estado, 'IGNORADA');
  assert.equal((await tarefaNoCronograma(P.gerente, criada.id)).fim, antes.fim);
  assert.equal(ok(await chamar(P.gerente, 'GET', `/api/eng/projetos/${lava.id}`)).ausencias.find((a) => a.pedido_id === ped.id).estado, 'IGNORADA');
});

test('Chegada acima do comprado: aceita com explicação, registra quanto veio a mais e avisa Suprimentos', async () => {
  const centro = ok(await chamar(P.adm, 'GET', '/api/centros')).find((c) => c.nome === 'Manutenção').id;
  const ped = ok(await chamar(P.func, 'POST', '/api/pedidos', { centro_id: centro,
    itens: [{ nome: 'Abraçadeira nylon', categoria: 'Consumíveis', unidade: 'un', quantidade: 2, descricao: '200 mm', prioridade: 'MEDIA', data_desejada: '2030-02-01' }] }), 201);
  const itemId = ped.itens[0].id;
  const item = async () => ok(await chamar(P.adm, 'GET', `/api/itens/${itemId}`));
  let it = await item();
  ok(await chamar(P.gerente, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: itemId, versao: it.versao, resultado: 'APROVADO' }] }));
  const forn = ok(await chamar(P.sup, 'GET', '/api/fornecedores'))[0];
  const cot = ok(await chamar(P.sup, 'POST', `/api/itens/${itemId}/cotacoes`, { fornecedor_id: forn.id, unitario: 5, frete: 0 }), 201);
  it = await item();
  ok(await chamar(P.sup, 'POST', `/api/itens/${itemId}/enviar-aprovacao`, { cotacao_id: cot.id, justificativa: 'Menor preço', versao: it.versao }));
  for (let volta = 0; volta < 4 && (await item()).estado !== 'APROVADO'; volta++) {
    for (const quem of [P.gerente, P.diretora]) {
      const x = ok(await chamar(quem, 'GET', '/api/aprovacoes')).itens.find((y) => y.id === itemId);
      if (x) ok(await chamar(quem, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: x.id, versao: x.versao, resultado: 'APROVADO' }] }));
    }
  }
  assert.equal((await item()).estado, 'APROVADO');
  const compra = ok(await chamar(P.sup, 'POST', '/api/compras', { item_id: itemId, quem_paga: 'EMPRESA', valor_total: 10, forma_pagamento: 'PIX' }), 201);
  // Primeiro a nota fiscal, depois a chegada (09/12/2026).
  const semNota = await chamar(P.est, 'POST', `/api/compras/${compra.id}/recebimentos`, { quantidade: 2, precisa_inspecao: false });
  assert.equal(semNota.status, 400);
  assert.match(semNota.corpo.erro, /nota fiscal/);
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64');
  const nota = ok(await chamar(P.sup, 'POST', '/api/documentos', { tipo: 'NFE', nome: 'nota.pdf', conteudo: pdf }), 201);
  ok(await chamar(P.sup, 'POST', `/api/compras/${compra.id}/documentos`, { anexos: [nota.id] }));
  // Veio 3 de 2 comprados: sem explicação, não registra.
  const sem = await chamar(P.est, 'POST', `/api/compras/${compra.id}/recebimentos`, { quantidade: 3, precisa_inspecao: false });
  assert.equal(sem.status, 400);
  assert.match(sem.corpo.erro || JSON.stringify(sem.corpo), /a mais/);
  const r = ok(await chamar(P.est, 'POST', `/api/compras/${compra.id}/recebimentos`, { quantidade: 3, precisa_inspecao: false, observacoes: 'Fornecedor mandou 1 de bonificação' }), 201);
  assert.equal(Number(r.recebimento.a_mais), 1);
  assert.equal(Number(ok(await chamar(P.sup, 'GET', '/api/compras')).find((x) => x.id === compra.id).a_mais), 1);
  assert.ok((await avisos(P.sup)).some((a) => a.titulo.toLowerCase().includes('a mais de abraçadeira nylon')));
  assert.ok((await avisos(P.func)).some((a) => a.texto.includes('a mais do que foi comprado')));
});
