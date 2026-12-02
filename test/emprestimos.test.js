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
const { obterBanco } = await import('../src/db/index.js');
const { enviarAvisosEmprestimos } = await import('../src/lib/emprestimos.js');
const EMAIL = { adm: 'rebecacarvalho.innomaker@gmail.com', est: 'estoque.teste@innomaker.test', sol: 'solicitante.teste@innomaker.test', outro: 'gerente.teste@innomaker.test' };
let server; let base; let equipamento; let unidade; let local; let centro; let emprestimo;

async function chamar(quem, metodo, url, dados, opId = crypto.randomUUID()) {
  const resposta = await fetch(base + url, { method: metodo, headers: { Cookie: `dev_email=${EMAIL[quem]}`, 'Content-Type': 'application/json', 'X-Request-Id': opId }, body: dados ? JSON.stringify(dados) : undefined });
  return { status: resposta.status, corpo: await resposta.json() };
}
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.corpo)); return r.corpo; };
const catalogo = async () => ok(await chamar('sol', 'GET', '/api/emprestimos-lava/catalogo'));
const detalhe = async () => ok(await chamar('sol', 'GET', `/api/emprestimos-lava/${emprestimo.id}`));
const devolver = async (lista, versao) => chamar('sol', 'POST', `/api/emprestimos-lava/${emprestimo.id}/devolucoes`, { versao: versao || (await detalhe()).versao, itens: lista });

before(async () => {
  await semear(); ({ server } = await criarServidor());
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`;
  local = ok(await chamar('est', 'GET', '/api/locais')).find((l) => l.nome === 'Armário 1');
  centro = ok(await chamar('est', 'GET', '/api/centros')).find((c) => c.tipo === 'PROJETO');
  const novo = (nome, classificacao, quantidade, manutencao = false) => chamar('est', 'POST', '/api/estoque', { nome, classificacao, quantidade, manutencao, categoria: 'Ferramentas', unidade: 'un', local_id: local.id, unitario: 100 });
  equipamento = ok(await novo('Chave LAVA teste', 'ATI', 5), 201).criados[0];
  unidade = ok(await novo('Furadeira LAVA teste', 'TEC', 1), 201).criados[0];
});
after(() => new Promise((r) => server.close(r)));

test('catálogo LAVA só expõe equipamentos habilitados e mantém controle de acesso', async () => {
  const c = await catalogo(); assert.equal(c.bloqueado, false); assert.equal(c.prazos.length, 5);
  assert.deepEqual(c.itens.map((i) => i.id).sort((a, b) => a - b), [equipamento.id, unidade.id].sort((a, b) => a - b));
  assert.equal((await chamar('sol', 'GET', '/api/emprestimos-lava?escopo=todos')).status, 403);
  assert.equal((await chamar('sol', 'GET', '/api/emprestimos-lava/manutencoes')).status, 403);
  // Consumível guardado no LAVA não entra no catálogo (só ativos e equipamentos técnicos).
  const consumidor = ok(await chamar('est', 'POST', '/api/estoque', { nome: 'Consumível', classificacao: 'CON', emprestavel_lava: true, quantidade: 1, categoria: 'Ferramentas', unidade: 'un', local_id: local.id }), 201).criados[0];
  assert.equal(consumidor.emprestavel_lava, false);
  assert.ok(!(await catalogo()).itens.some((i) => i.id === consumidor.id));
});

test('sublocais e catálogo automático: no LAVA entra, fora do LAVA sai', async () => {
  const locais = ok(await chamar('est', 'GET', '/api/locais'));
  const lava = locais.find((l) => l.nome === 'LAVA');
  assert.equal(local.caminho, 'LAVA › Armário 1');
  assert.equal(local.na_lava, true);
  // Nome repetido só é recusado entre irmãos; laço (local dentro de um sublocal dele) também.
  assert.equal((await chamar('est', 'POST', '/api/locais', { nome: 'armário 1', pai_id: lava.id })).status, 409);
  const solto = ok(await chamar('est', 'POST', '/api/locais', { nome: 'Armário 1' }), 201);
  assert.equal(solto.na_lava, false);
  const lavaAtual = locais.find((l) => l.id === lava.id);
  assert.equal((await chamar('est', 'PUT', `/api/locais/${lava.id}`, { nome: 'LAVA', pai_id: local.id, versao: lavaAtual.versao, motivo: 'teste' })).status, 400);
  // Item que sai do LAVA deixa o catálogo; volta e entra de novo.
  const novo = ok(await chamar('est', 'POST', '/api/estoque', { nome: 'Osciloscópio LAVA', classificacao: 'TEC', quantidade: 1, categoria: 'Ferramentas', unidade: 'un', local_id: solto.id, unitario: 10 }), 201).criados[0];
  assert.equal(novo.emprestavel_lava, false);
  ok(await chamar('est', 'POST', `/api/estoque/${novo.id}/transferir`, { local_id: local.id, motivo: 'Guardar no LAVA', versao: novo.versao }), 201);
  assert.ok((await catalogo()).itens.some((i) => i.id === novo.id && i.armario === 'Armário 1'));
  // Armário inteiro movido para dentro do LAVA: os itens dele entram juntos.
  const outro = ok(await chamar('est', 'POST', '/api/estoque', { nome: 'Multímetro solto', classificacao: 'ATI', quantidade: 1, categoria: 'Ferramentas', unidade: 'un', local_id: solto.id, unitario: 10 }), 201).criados[0];
  const s = ok(await chamar('est', 'GET', '/api/locais')).find((l) => l.id === solto.id);
  ok(await chamar('est', 'PUT', `/api/locais/${solto.id}`, { nome: 'Armário 2', pai_id: lava.id, versao: s.versao, motivo: 'Armário do LAVA' }));
  const cat = ok(await chamar('est', 'GET', '/api/emprestimos-lava/catalogo'));
  assert.ok(cat.itens.some((i) => i.id === outro.id && i.local_nome === 'LAVA › Armário 2'));
  // Visão por armário: Estoque vê com quem está; quem só pede, não.
  assert.ok(cat.itens.every((i) => 'posse' in i));
  assert.ok(ok(await chamar('sol', 'GET', '/api/emprestimos-lava/catalogo')).itens.every((i) => !('posse' in i)));
  // Local com sublocais não pode ser excluído.
  assert.equal((await chamar('est', 'DELETE', `/api/locais/${lava.id}`, { motivo: 'teste' })).status, 409);
});

test('retirada com vários itens reserva o saldo uma única vez e não gera custo', async () => {
  const db = await obterBanco();
  const antes = Number((await db.query('select count(*) as n from estoque_movimentos')).rows[0].n);
  const dados = { prazo_horas: 24, observacao: 'Uso no laboratório', itens: [{ estoque_id: equipamento.id, quantidade: 3 }, { estoque_id: unidade.id, quantidade: 1 }] };
  const opId = crypto.randomUUID();
  emprestimo = ok(await chamar('sol', 'POST', '/api/emprestimos-lava', dados, opId), 201);
  assert.match(emprestimo.codigo, /^EMP-LAVA-\d{4}$/);
  assert.equal(ok(await chamar('sol', 'POST', '/api/emprestimos-lava', dados, opId), 201).id, emprestimo.id);
  const c = await catalogo(); assert.equal(Number(c.itens.find((i) => i.id === equipamento.id).disponivel), 2);
  assert.equal(Number(c.itens.find((i) => i.id === unidade.id).disponivel), 0);
  const inventario = ok(await chamar('est', 'GET', `/api/estoque/${equipamento.id}`));
  assert.equal(Number(inventario.saldo_total), 5); assert.equal(Number(inventario.em_posse_lava), 3);
  const resumo = ok(await chamar('est', 'GET', '/api/estoque/resumo'));
  assert.ok(resumo.por_classe.some((x) => x.prefixo === 'ATI' && Number(x.valor) >= 500));
  assert.equal(Number((await db.query('select count(*) as n from estoque_movimentos')).rows[0].n), antes);
  assert.equal((await chamar('outro', 'GET', `/api/emprestimos-lava/${emprestimo.id}`)).status, 403);
  assert.equal(ok(await chamar('est', 'GET', '/api/emprestimos-lava?escopo=todos')).length, 1);
});

test('saldo emprestado não pode ser retirado nem baixado; lote inválido é revertido', async () => {
  const repetir = { prazo_horas: 2, itens: [{ estoque_id: equipamento.id, quantidade: 1 }, { estoque_id: unidade.id, quantidade: 1 }] };
  assert.equal((await chamar('outro', 'POST', '/api/emprestimos-lava', repetir)).status, 409);
  assert.equal(Number((await catalogo()).itens.find((i) => i.id === equipamento.id).disponivel), 2);
  const e = ok(await chamar('est', 'GET', `/api/estoque/${equipamento.id}`));
  assert.equal((await chamar('est', 'POST', `/api/estoque/${e.id}/baixas`, { versao: e.versao, quantidade: 3, centro_id: centro.id })).status, 400);
  assert.equal((await chamar('sol', 'POST', '/api/emprestimos-lava', { prazo_horas: 8, itens: [{ estoque_id: e.id, quantidade: 1 }] })).status, 400);
  assert.equal((await chamar('sol', 'POST', '/api/emprestimos-lava', { prazo_horas: 2, itens: [{ estoque_id: e.id, quantidade: 1 }, { estoque_id: e.id, quantidade: 1 }] })).status, 400);
  assert.equal((await chamar('sol', 'POST', '/api/emprestimos-lava', { prazo_horas: 2, itens: [{ estoque_id: e.id, quantidade: 0.5 }] })).status, 400);
});

test('devolução parcial libera somente unidades boas e exige descrição de problemas', async () => {
  const em = await detalhe(); const i = em.itens.find((i) => i.estoque_id === equipamento.id);
  const serial = em.itens.find((i) => i.estoque_id === unidade.id);
  assert.equal((await devolver([{ item_id: serial.id, quantidade: 0.5, condicao: 'NORMAL' }])).status, 400);
  assert.equal((await chamar('outro', 'POST', `/api/emprestimos-lava/${em.id}/devolucoes`, { versao: em.versao, itens: [{ item_id: i.id, quantidade: 1, condicao: 'NORMAL' }] })).status, 403);
  assert.equal((await devolver([{ item_id: i.id, quantidade: 2, condicao: 'DANIFICADO', quantidade_problema: 1 }])).status, 400);
  assert.equal((await devolver([{ item_id: i.id, quantidade: 2, condicao: 'DANIFICADO', quantidade_problema: 0.5, descricao: 'Quebrou' }])).status, 400);
  ok(await devolver([{ item_id: i.id, quantidade: 2, condicao: 'DANIFICADO', quantidade_problema: 1, descricao: 'Cabo solto' }]), 201);
  const c = (await catalogo()).itens.find((i) => i.id === equipamento.id);
  assert.equal(Number(c.disponivel), 3); assert.equal(Number(c.em_posse), 1); assert.equal(Number(c.em_manutencao), 1);
  assert.equal((await detalhe()).devolvido_em, null);
  assert.equal((await devolver([{ item_id: i.id, quantidade: 2, condicao: 'NORMAL' }])).status, 400);
  assert.equal((await devolver([{ item_id: i.id, quantidade: 1, condicao: 'NORMAL' }], em.versao)).status, 409);
});

test('retiradas simultâneas não emprestam a mesma unidade duas vezes', async () => {
  const e = (await catalogo()).itens.find((i) => i.id === equipamento.id);
  const r = await Promise.all(['sol', 'outro'].map((quem) => chamar(quem, 'POST', '/api/emprestimos-lava', { prazo_horas: 6, itens: [{ estoque_id: e.id, quantidade: e.disponivel }] })));
  assert.deepEqual(r.map((x) => x.status).sort(), [201, 409]);
  assert.equal(Number((await catalogo()).itens.find((i) => i.id === equipamento.id).disponivel), 0);
});

test('aviso próximo do prazo e aviso diário de atraso não duplicam', async () => {
  const db = await obterBanco();
  await db.query("update emprestimos_lava set prazo_em = now() + interval '20 minutes' where id = $1", [emprestimo.id]);
  const contar = async () => Number((await db.query("select count(*) as n from notificacoes where titulo like $1", [`%· ${emprestimo.codigo}`])).rows[0].n);
  await enviarAvisosEmprestimos(); const primeiro = await contar(); await enviarAvisosEmprestimos(); assert.equal(await contar(), primeiro);
  await db.query("update emprestimos_lava set prazo_em = now() - interval '1 minute' where id = $1", [emprestimo.id]);
  await enviarAvisosEmprestimos(); const atrasado = await contar(); assert.ok(atrasado > primeiro);
  await enviarAvisosEmprestimos(); assert.equal(await contar(), atrasado);
});

test('atraso bloqueia nova retirada; configuração permite exceção e devolução encerra o empréstimo', async () => {
  assert.equal((await catalogo()).bloqueado, true);
  assert.equal((await chamar('sol', 'POST', '/api/emprestimos-lava', { prazo_horas: 2, itens: [{ estoque_id: equipamento.id, quantidade: 1 }] })).status, 400);
  const cfg = await chamar('adm', 'PUT', '/api/configuracoes/emprestimos_lava_permitir_atraso', { valor: true, motivo: 'Exceção de teste' }); ok(cfg);
  assert.equal((await catalogo()).bloqueado, false);
  const em = await detalhe();
  ok(await devolver(em.itens.filter((i) => i.pendente > 0).map((i) => ({ item_id: i.id, quantidade: i.pendente, condicao: 'NORMAL' }))), 201);
  assert.ok((await detalhe()).devolvido_em);
  assert.equal(Number((await catalogo()).itens.find((i) => i.id === unidade.id).disponivel), 1);
  assert.equal((await devolver([{ item_id: em.itens[0].id, quantidade: 1, condicao: 'NORMAL' }])).status, 409);
});

test('somente equipe autorizada libera manutenção com justificativa e conserva o histórico', async () => {
  const lista = ok(await chamar('est', 'GET', '/api/emprestimos-lava/manutencoes')); const m = lista[0];
  const dados = { versao: m.versao, solucao: 'Cabo reparado e equipamento testado' };
  const antes = Number((await catalogo()).itens.find((i) => i.id === equipamento.id).disponivel);
  assert.equal((await chamar('sol', 'POST', `/api/emprestimos-lava/manutencoes/${m.id}/concluir`, dados)).status, 403);
  assert.equal((await chamar('est', 'POST', `/api/emprestimos-lava/manutencoes/${m.id}/concluir`, { versao: m.versao })).status, 400);
  ok(await chamar('est', 'POST', `/api/emprestimos-lava/manutencoes/${m.id}/concluir`, dados));
  const e = (await catalogo()).itens.find((i) => i.id === equipamento.id);
  assert.equal(Number(e.disponivel), antes + 1); assert.equal(Number(e.em_manutencao), 0);
  assert.equal((await chamar('est', 'POST', `/api/emprestimos-lava/manutencoes/${m.id}/concluir`, dados)).status, 409);
  assert.equal((await detalhe()).devolucoes.length, 3);
  const historico = ok(await chamar('est', 'GET', `/api/historico/estoque/${equipamento.id}`));
  assert.ok(historico.some((h) => h.acao === 'Retirada por empréstimo LAVA'));
  assert.ok(historico.some((h) => h.acao === 'Equipamento LAVA liberado após manutenção'));
});
