// Permissões pelos grupos do Authelia, como em produção: o proxy repassa Remote-Email e Remote-Groups.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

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

test('sem o grupo funcionarios ninguém entra', async () => {
  const r = await chamar('visitante@innomaker.com.br', 'Compras_Suprimentos', 'GET', '/api/me');
  assert.equal(r.status, 403);
  assert.match(r.corpo.erro, /funcionarios/);
  assert.equal((await chamar('outro@innomaker.com.br', '', 'GET', '/api/me')).status, 403);
});

test('funcionarios libera Minhas; os demais grupos liberam suas áreas', async () => {
  assert.deepEqual(await areas('ana@innomaker.com.br', 'funcionarios'), ['solicitacao', 'minhas']);
  assert.deepEqual(await areas('bia@innomaker.com.br', 'funcionarios,Compras_Suprimentos'), ['solicitacao', 'minhas', 'suprimentos', 'consulta']);
  assert.deepEqual(await areas('caio@innomaker.com.br', 'funcionarios, Compras_Financeiro'), ['solicitacao', 'minhas', 'financeiro', 'consulta']);
  assert.deepEqual(await areas('rebeca@innomaker.com.br', 'funcionarios,sac_admin'), ['solicitacao', 'minhas', 'adm']);
  assert.deepEqual(await areas('davi@innomaker.com.br', 'funcionarios,Compras_Manutencao'), ['solicitacao', 'minhas', 'manutencao']);
});

test('trocar o grupo no Authelia muda o acesso no próximo acesso', async () => {
  assert.ok((await areas('dani@innomaker.com.br', 'funcionarios,Compras_Financeiro')).includes('financeiro'));
  const depois = await areas('dani@innomaker.com.br', 'funcionarios');
  assert.ok(!depois.includes('financeiro'));
  assert.equal((await chamar('dani@innomaker.com.br', 'funcionarios', 'GET', '/api/financeiro/compras')).status, 403);
});

// Desde 08/12/2026: ser Gerente ou Diretor não dá a área Consulta; a pessoa abre a Consulta só com
// os itens dos centros de que cuida.
test('Gerente ou Diretor de um centro de custo não ganha a área Consulta, mas consulta os seus centros', async () => {
  const adm = ['rebeca@innomaker.com.br', 'funcionarios,sac_admin'];
  await areas('gil@innomaker.com.br', 'funcionarios');
  await areas('helo@innomaker.com.br', 'funcionarios');
  const pessoas = (await chamar(...adm, 'GET', '/api/usuarios/opcoes')).corpo;
  const gil = pessoas.find((p) => p.email === 'gil@innomaker.com.br');
  const helo = pessoas.find((p) => p.email === 'helo@innomaker.com.br');
  assert.ok(!(await areas('gil@innomaker.com.br', 'funcionarios')).includes('consulta'));
  const r = await chamar(...adm, 'POST', '/api/centros', { tipo: 'AREA', nome: 'Oficina Naval', gerente_id: gil.id, diretor_id: helo.id });
  assert.equal(r.status, 201);
  assert.ok(!(await areas('gil@innomaker.com.br', 'funcionarios')).includes('consulta'));
  assert.ok(!(await areas('helo@innomaker.com.br', 'funcionarios')).includes('consulta'));
  assert.equal((await chamar('gil@innomaker.com.br', 'funcionarios', 'GET', '/api/consulta/itens')).status, 200);
});

test('ADM pelo grupo sac_admin; o último administrador não é desativado', async () => {
  const adm = ['rebeca@innomaker.com.br', 'funcionarios,sac_admin'];
  const lista = (await chamar(...adm, 'GET', '/api/usuarios')).corpo;
  const rebeca = lista.find((u) => u.email === 'rebeca@innomaker.com.br');
  assert.deepEqual(rebeca.grupos, ['funcionarios', 'sac_admin']);
  assert.ok(rebeca.efetivas.includes('adm'));
  const r = await chamar(...adm, 'PUT', `/api/usuarios/${rebeca.id}`, { permissoes: [], ativo: false, versao: rebeca.versao, motivo: 'teste do último administrador' });
  assert.equal(r.status, 400);
  // Quem não está no sac_admin não chega às telas de ADM.
  assert.equal((await chamar('ana@innomaker.com.br', 'funcionarios', 'GET', '/api/usuarios')).status, 403);
  const db = await obterBanco();
  assert.ok(db);
});

test('números do projeto e histórico ficam só para quem pode ver o registro', async () => {
  const adm = ['rebeca@innomaker.com.br', 'funcionarios,sac_admin'];
  await areas('ivo@innomaker.com.br', 'funcionarios');
  await areas('jade@innomaker.com.br', 'funcionarios');
  const pessoas = (await chamar(...adm, 'GET', '/api/usuarios/opcoes')).corpo;
  const ivo = pessoas.find((p) => p.email === 'ivo@innomaker.com.br');
  const r = await chamar(...adm, 'POST', '/api/centros', { tipo: 'PROJETO', numero: 77, nome: 'Barco Solar', gerente_id: ivo.id, diretor_id: ivo.id });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  const projeto = r.corpo.id;
  // Jade não cuida do projeto nem está no grupo dele: não vê o projeto em Serviços nem abre.
  const jade = ['jade@innomaker.com.br', 'funcionarios'];
  assert.equal((await chamar(...jade, 'GET', `/api/projetos/${projeto}/resumo`)).status, 403);
  assert.equal((await chamar(...jade, 'GET', `/api/projetos/${projeto}`)).status, 403);
  assert.equal((await chamar(...jade, 'GET', `/api/projetos/${projeto}/materiais`)).status, 403);
  assert.ok(!(await chamar(...jade, 'GET', '/api/projetos')).corpo.some((p) => p.id === projeto));
  // Quem está no grupo do projeto vê tudo, menos os números, o resumo e a visão do cliente.
  const kai = ['kai@innomaker.com.br', 'funcionarios,Projeto_Barco Solar'];
  assert.equal((await chamar(...kai, 'GET', `/api/projetos/${projeto}/materiais`)).status, 200);
  const det = (await chamar(...kai, 'GET', `/api/projetos/${projeto}`)).corpo;
  assert.equal(det.ve_numeros, false);
  assert.equal(det.pode_editar, false);
  assert.equal((await chamar(...kai, 'GET', `/api/projetos/${projeto}/resumo`)).status, 403);
  assert.equal((await chamar(...kai, 'GET', '/api/projetos')).corpo.find((p) => p.id === projeto).realizado, null);
  // O Gerente do projeto vê tudo, inclusive os números; o ADM vê todos os projetos.
  assert.equal((await chamar('ivo@innomaker.com.br', 'funcionarios', 'GET', `/api/projetos/${projeto}`)).corpo.ve_numeros, true);
  assert.ok((await chamar(...adm, 'GET', '/api/projetos')).corpo.some((p) => p.id === projeto));
  assert.equal((await chamar(...jade, 'GET', '/api/historico/estoque/1')).status, 403);
  assert.equal((await chamar(...jade, 'GET', '/api/historico/item/1')).status, 403);
  // O Gerente do projeto vê.
  assert.equal((await chamar('ivo@innomaker.com.br', 'funcionarios', 'GET', `/api/projetos/${projeto}/resumo`)).status, 200);
  // Histórico de cadastro continua aberto, sem o e-mail de quem agiu.
  const h = await chamar(...jade, 'GET', `/api/historico/centro_custo/${projeto}`);
  assert.equal(h.status, 200);
  assert.ok(h.corpo.length && h.corpo.every((x) => !('usuario_email' in x)));
});

test('pedido livre em projeto: qualquer pessoa vê e pede em todos os projetos; entra como não previsto', async () => {
  const adm = ['rebeca@innomaker.com.br', 'funcionarios,sac_admin'];
  const lia = ['lia@innomaker.com.br', 'funcionarios,Projeto_Barco Solar'];
  const caio = ['caio2@innomaker.com.br', 'funcionarios'];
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
  const adm = ['rebeca@innomaker.com.br', 'funcionarios,sac_admin'];
  const lia = ['lia@innomaker.com.br', 'funcionarios,Projeto_Barco Solar'];
  const caio = ['caio2@innomaker.com.br', 'funcionarios'];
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
