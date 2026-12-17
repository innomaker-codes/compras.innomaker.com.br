// Permissões pelos grupos do Authelia, como em produção: o proxy repassa Remote-Email e Remote-Groups.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';

process.env.AUTH_MODE = 'proxy';
process.env.PGLITE_DIR = 'memory://';
process.env.DB_DRIVER = 'pglite';
process.env.ADMIN_EMAILS = '';
process.env.ROTINAS = 'off';

const { criarServidor } = await import('../src/server.js');
const { migrar } = await import('../src/db/migrate.js');
const { obterBanco } = await import('../src/db/index.js');

let base;
let servidor;

before(async () => {
  await migrar({ silencioso: true });
  ({ server: servidor } = await criarServidor());
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
});
after(() => new Promise((r) => servidor.close(r)));

async function chamar(email, grupos, metodo, url, dados) {
  const headers = { 'Remote-Email': email, 'Remote-Name': email.split('@')[0], 'Remote-Groups': grupos, Accept: 'application/json' };
  if (metodo !== 'GET') {
    headers['Content-Type'] = 'application/json';
    headers['X-Request-Id'] = crypto.randomUUID();
  }
  const r = await fetch(base + url, { method: metodo, headers, body: dados ? JSON.stringify(dados) : undefined });
  return { status: r.status, corpo: await r.json() };
}
const areas = async (email, grupos) => (await chamar(email, grupos, 'GET', '/api/me')).corpo.usuario?.permissoes;

test('migração dos nomes preserva sac_admin, grupos de projeto e não converte extras em grupos', async () => {
  const db = await obterBanco();
  const uid = (await db.query(`insert into usuarios (email, nome, grupos, permissoes)
    values ('migracao-grupos@innomaker.test', 'Migração dos grupos', $1, '{estoque}') returning id`,
    [['funcionarios', 'RH', 'Compras_Engenharia', 'Compras_Financeiro', 'Compras_Manutencao', 'Compras_Suprimentos', 'sac_admin', 'Projeto_LAVA']])).rows[0].id;
  const sql = await readFile(new URL('../src/db/migrations/080_nomes_grupos.sql', import.meta.url), 'utf8');
  await db.exec(sql);
  const u = (await db.query('select grupos, permissoes from usuarios where id = $1', [uid])).rows[0];
  assert.deepEqual(u.grupos, ['Grupo_Funcionarios', 'Grupo_RH', 'Grupo_Engenharia', 'Grupo_Financeiro', 'Grupo_Manutencao', 'Grupo_Suprimentos', 'sac_admin', 'Projeto_LAVA']);
  assert.deepEqual(u.permissoes, ['estoque']);
  await db.exec(sql);
  assert.deepEqual((await db.query('select grupos from usuarios where id = $1', [uid])).rows[0].grupos, u.grupos);
  await db.query('delete from usuarios where id = $1', [uid]);
});

test('sem o grupo funcionarios ninguém entra', async () => {
  const r = await chamar('visitante@innomaker.com.br', 'Grupo_Suprimentos', 'GET', '/api/me');
  assert.equal(r.status, 403);
  assert.match(r.corpo.erro, /Grupo_Funcionarios/);
  assert.equal((await chamar('outro@innomaker.com.br', '', 'GET', '/api/me')).status, 403);
});

test('funcionarios libera Minhas; os demais grupos liberam suas áreas', async () => {
  assert.deepEqual(await areas('ana@innomaker.com.br', 'Grupo_Funcionarios'), ['solicitacao', 'minhas']);
  assert.deepEqual(await areas('bia@innomaker.com.br', 'Grupo_Funcionarios,Grupo_Suprimentos'), ['solicitacao', 'minhas', 'suprimentos', 'estoque', 'consulta']);
  assert.deepEqual(await areas('caio@innomaker.com.br', 'Grupo_Funcionarios, Grupo_Financeiro'), ['solicitacao', 'minhas', 'financeiro', 'consulta']);
  assert.deepEqual(await areas('rebeca@innomaker.com.br', 'Grupo_Funcionarios,sac_admin'), ['solicitacao', 'minhas', 'adm']);
  assert.deepEqual(await areas('davi@innomaker.com.br', 'Grupo_Funcionarios,Grupo_Manutencao'), ['solicitacao', 'minhas', 'manutencao']);
  assert.deepEqual(await areas('estoque-login@innomaker.com.br', 'Grupo_Funcionarios,Grupo_Estoque'), ['solicitacao', 'minhas']);
  assert.deepEqual(await areas('consulta-login@innomaker.com.br', 'Grupo_Funcionarios,Grupo_Consulta'), ['solicitacao', 'minhas', 'consulta']);
});

test('permissões extras antigas e ADMIN_EMAILS não concedem áreas sem os grupos correspondentes', async () => {
  const { config } = await import('../src/config.js');
  const email = 'sem-atalho-admin@innomaker.com.br';
  config.emailsAdm.push(email);
  try {
    assert.deepEqual(await areas(email, 'Grupo_Funcionarios'), ['solicitacao', 'minhas']);
    const db = await obterBanco();
    await db.query("update usuarios set permissoes = '{adm,rh,manutencao,financeiro,estoque}' where email = $1", [email]);
    assert.deepEqual(await areas(email, 'Grupo_Funcionarios'), ['solicitacao', 'minhas']);
    assert.equal((await chamar(email, 'Grupo_Funcionarios', 'GET', '/api/usuarios')).status, 403);
  } finally {
    config.emailsAdm.splice(config.emailsAdm.indexOf(email), 1);
  }
});

test('trocar o grupo no Authelia muda o acesso no próximo acesso', async () => {
  assert.ok((await areas('dani@innomaker.com.br', 'Grupo_Funcionarios,Grupo_Financeiro')).includes('financeiro'));
  const depois = await areas('dani@innomaker.com.br', 'Grupo_Funcionarios');
  assert.ok(!depois.includes('financeiro'));
  assert.equal((await chamar('dani@innomaker.com.br', 'Grupo_Funcionarios', 'GET', '/api/financeiro/compras')).status, 403);
});

test('Grupo_Manutencao concede gestão pelo login, sem vínculo com o centro; removê-lo revoga a gestão', async () => {
  const email = 'gestao-pelo-login@innomaker.com.br';
  const gestor = 'Grupo_Funcionarios,Grupo_Manutencao';
  const r = await chamar(email, gestor, 'GET', '/api/manutencao/papel');
  assert.equal(r.status, 200);
  assert.equal(r.corpo.gestor, true);
  assert.equal(r.corpo.gestao, true);
  assert.equal((await chamar(email, gestor, 'GET', '/api/manutencao/planos')).status, 200);
  const semGrupo = await chamar(email, 'Grupo_Funcionarios', 'GET', '/api/manutencao/papel');
  assert.equal(semGrupo.corpo.tecnico, true);
  assert.equal(semGrupo.corpo.gestor, false);
  assert.equal(semGrupo.corpo.ve_tudo, false);
  assert.equal((await chamar(email, 'Grupo_Funcionarios', 'GET', '/api/manutencao/planos')).status, 403);
});

test('Gerente e Diretor de qualquer centro ativo recebem Consulta; sem vínculo ativo o acesso é revogado', async () => {
  const adm = ['rebeca@innomaker.com.br', 'Grupo_Funcionarios,sac_admin'];
  await areas('gil@innomaker.com.br', 'Grupo_Funcionarios');
  await areas('helo@innomaker.com.br', 'Grupo_Funcionarios');
  const pessoas = (await chamar(...adm, 'GET', '/api/usuarios/opcoes')).corpo;
  const gil = pessoas.find((p) => p.email === 'gil@innomaker.com.br');
  const helo = pessoas.find((p) => p.email === 'helo@innomaker.com.br');
  assert.ok(!(await areas('gil@innomaker.com.br', 'Grupo_Funcionarios')).includes('consulta'));
  const r = await chamar(...adm, 'POST', '/api/centros', { tipo: 'AREA', nome: 'Oficina Naval', gerente_id: gil.id, diretor_id: helo.id });
  assert.equal(r.status, 201);
  assert.ok((await areas('gil@innomaker.com.br', 'Grupo_Funcionarios')).includes('consulta'));
  assert.ok((await areas('helo@innomaker.com.br', 'Grupo_Funcionarios')).includes('consulta'));
  assert.equal((await chamar('gil@innomaker.com.br', 'Grupo_Funcionarios', 'GET', '/api/consulta/itens')).status, 200);
  const db = await obterBanco();
  await db.query('update centros_custo set ativo = false where id = $1', [r.corpo.id]);
  assert.ok(!(await areas('gil@innomaker.com.br', 'Grupo_Funcionarios')).includes('consulta'));
  assert.ok(!(await areas('helo@innomaker.com.br', 'Grupo_Funcionarios')).includes('consulta'));
  assert.equal((await chamar('gil@innomaker.com.br', 'Grupo_Funcionarios', 'GET', '/api/consulta/itens')).status, 403);
});

test('ADM pelo grupo sac_admin; o último administrador não é desativado', async () => {
  const adm = ['rebeca@innomaker.com.br', 'Grupo_Funcionarios,sac_admin'];
  const lista = (await chamar(...adm, 'GET', '/api/usuarios')).corpo;
  const rebeca = lista.find((u) => u.email === 'rebeca@innomaker.com.br');
  assert.deepEqual(rebeca.grupos, ['Grupo_Funcionarios', 'sac_admin']);
  assert.ok(rebeca.efetivas.includes('adm'));
  const r = await chamar(...adm, 'PUT', `/api/usuarios/${rebeca.id}`, { permissoes: [], ativo: false, versao: rebeca.versao, motivo: 'teste do último administrador' });
  assert.equal(r.status, 400);
  // Quem não está no sac_admin não chega às telas de ADM.
  assert.equal((await chamar('ana@innomaker.com.br', 'Grupo_Funcionarios', 'GET', '/api/usuarios')).status, 403);
  const db = await obterBanco();
  assert.ok(db);
});

test('números do projeto e histórico ficam só para quem pode ver o registro', async () => {
  const adm = ['rebeca@innomaker.com.br', 'Grupo_Funcionarios,sac_admin'];
  await areas('ivo@innomaker.com.br', 'Grupo_Funcionarios');
  await areas('jade@innomaker.com.br', 'Grupo_Funcionarios');
  const pessoas = (await chamar(...adm, 'GET', '/api/usuarios/opcoes')).corpo;
  const ivo = pessoas.find((p) => p.email === 'ivo@innomaker.com.br');
  const r = await chamar(...adm, 'POST', '/api/centros', { tipo: 'PROJETO', numero: 77, nome: 'Barco Solar', gerente_id: ivo.id, diretor_id: ivo.id });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  const projeto = r.corpo.id;
  // Jade não cuida do projeto nem está no grupo dele: não vê o projeto em Serviços nem abre.
  const jade = ['jade@innomaker.com.br', 'Grupo_Funcionarios'];
  assert.equal((await chamar(...jade, 'GET', `/api/projetos/${projeto}/resumo`)).status, 403);
  assert.equal((await chamar(...jade, 'GET', `/api/projetos/${projeto}`)).status, 403);
  assert.equal((await chamar(...jade, 'GET', `/api/projetos/${projeto}/materiais`)).status, 403);
  assert.ok(!(await chamar(...jade, 'GET', '/api/projetos')).corpo.some((p) => p.id === projeto));
  // Quem está no grupo do projeto vê tudo, menos os números, o resumo e a visão do cliente.
  const kai = ['kai@innomaker.com.br', 'Grupo_Funcionarios,Projeto_Barco Solar'];
  assert.equal((await chamar(...kai, 'GET', `/api/projetos/${projeto}/materiais`)).status, 200);
  const det = (await chamar(...kai, 'GET', `/api/projetos/${projeto}`)).corpo;
  assert.equal(det.ve_numeros, false);
  assert.equal(det.pode_editar, false);
  assert.equal((await chamar(...kai, 'GET', `/api/projetos/${projeto}/resumo`)).status, 403);
  assert.equal((await chamar(...kai, 'GET', '/api/projetos')).corpo.find((p) => p.id === projeto).realizado, null);
  // O Gerente do projeto vê tudo, inclusive os números; o ADM vê todos os projetos.
  assert.equal((await chamar('ivo@innomaker.com.br', 'Grupo_Funcionarios', 'GET', `/api/projetos/${projeto}`)).corpo.ve_numeros, true);
  assert.ok((await chamar(...adm, 'GET', '/api/projetos')).corpo.some((p) => p.id === projeto));
  assert.equal((await chamar(...jade, 'GET', '/api/historico/estoque/1')).status, 403);
  assert.equal((await chamar(...jade, 'GET', '/api/historico/item/1')).status, 403);
  // O Gerente do projeto vê.
  assert.equal((await chamar('ivo@innomaker.com.br', 'Grupo_Funcionarios', 'GET', `/api/projetos/${projeto}/resumo`)).status, 200);
  // Histórico de cadastro continua aberto, sem o e-mail de quem agiu.
  const h = await chamar(...jade, 'GET', `/api/historico/centro_custo/${projeto}`);
  assert.equal(h.status, 200);
  assert.ok(h.corpo.length && h.corpo.every((x) => !('usuario_email' in x)));
});

test('pedido livre em projeto: qualquer pessoa vê e pede em todos os projetos; entra como não previsto', async () => {
  const adm = ['rebeca@innomaker.com.br', 'Grupo_Funcionarios,sac_admin'];
  const lia = ['lia@innomaker.com.br', 'Grupo_Funcionarios,Projeto_Barco Solar'];
  const caio = ['caio2@innomaker.com.br', 'Grupo_Funcionarios'];
  await areas(...lia);
  await areas(...caio);
  const projeto = (await chamar(...adm, 'GET', '/api/projetos')).corpo.find((p) => p.nome === 'Barco Solar');
  assert.ok(projeto, 'o teste anterior cria o projeto Barco Solar');
  // Todos os projetos aparecem para qualquer pessoa, com ou sem o grupo do projeto.
  assert.ok((await chamar(...lia, 'GET', '/api/solicitacao/centros')).corpo.some((c) => c.id === projeto.id));
  assert.ok((await chamar(...caio, 'GET', '/api/solicitacao/centros')).corpo.some((c) => c.id === projeto.id));
  const item = { nome: 'Cabo 6mm', descricao: 'Rolo de 50 m', categoria: 'Elétrica', quantidade: 1, unidade: 'un', data_desejada: '2030-03-01', prioridade: 'ALTA' };
  assert.equal((await chamar(...caio, 'POST', '/api/pedidos', { centro_id: projeto.id, itens: [item] })).status, 201);
  const r = await chamar(...lia, 'POST', '/api/pedidos', { centro_id: projeto.id, itens: [item] });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  const it = r.corpo.itens[0];
  assert.equal(it.tipo, 'NAO_PREVISTO');
  assert.equal(it.estado, 'AGUARDANDO_NECESSIDADE');
  assert.equal(it.prioridade, 'ALTA');
  assert.equal(it.data_desejada, '2030-03-01');
  // Com valor unitário, o frete passa a ser obrigatório; o link de compra não (compra presencial).
  const semFrete = await chamar(...lia, 'POST', '/api/pedidos', { centro_id: projeto.id, itens: [{ ...item, preco_estimado: 30 }] });
  assert.equal(semFrete.status, 400);
  assert.match(semFrete.corpo.erro, /frete/);
  const semLink = await chamar(...lia, 'POST', '/api/pedidos', { centro_id: projeto.id, itens: [{ ...item, preco_estimado: 30, frete: 0 }] });
  assert.equal(semLink.status, 201, JSON.stringify(semLink.corpo));
  // Sem prioridade ou data desejada não passa.
  assert.equal((await chamar(...lia, 'POST', '/api/pedidos', { centro_id: projeto.id, itens: [{ ...item, prioridade: '' }] })).status, 400);
  assert.equal((await chamar(...lia, 'POST', '/api/pedidos', { centro_id: projeto.id, itens: [{ ...item, data_desejada: '' }] })).status, 400);
});

test('lista prevista: só o grupo do projeto, quem cuida dele e o ADM; avulsos para todos', async () => {
  const adm = ['rebeca@innomaker.com.br', 'Grupo_Funcionarios,sac_admin'];
  const lia = ['lia@innomaker.com.br', 'Grupo_Funcionarios,Projeto_Barco Solar'];
  const caio = ['caio2@innomaker.com.br', 'Grupo_Funcionarios'];
  const projeto = (await chamar(...adm, 'GET', '/api/projetos')).corpo.find((p) => p.nome === 'Barco Solar');
  const mat = await chamar(...adm, 'POST', `/api/projetos/${projeto.id}/materiais`, {
    lista: 'PREVISTA', importacao: 'NAC', categoria: 'Elétrica', nome: 'Inversor 3kW', quantidade: 1, unidade: 'un', preco: 2500,
  });
  assert.equal(mat.status, 201, JSON.stringify(mat.corpo));
  const usa = async (quem) => (await chamar(...quem, 'GET', '/api/solicitacao/centros')).corpo.find((c) => c.id === projeto.id).usa_lista;
  assert.equal(await usa(lia), true);
  assert.equal(await usa(adm), true);
  assert.equal(await usa(caio), false);
  // Quem está no grupo vê a lista, com os preços (teto e voucher continuam só para quem vê os números).
  const lista = await chamar(...lia, 'GET', `/api/solicitacao/centros/${projeto.id}/lista`);
  assert.equal(lista.status, 200);
  const m = lista.corpo.find((x) => x.id === mat.corpo.id);
  assert.ok(m);
  assert.equal(Number(m.preco), 2500);
  assert.ok((await chamar(...adm, 'GET', `/api/solicitacao/centros/${projeto.id}/lista`)).corpo.find((x) => x.id === mat.corpo.id).preco > 0);
  // Fora do grupo: não vê nem pede pela lista prevista.
  assert.equal((await chamar(...caio, 'GET', `/api/solicitacao/centros/${projeto.id}/lista`)).status, 403);
  assert.equal((await chamar(...caio, 'POST', '/api/pedidos', { centro_id: projeto.id, materiais: [{ material_id: mat.corpo.id }] })).status, 403);
});
