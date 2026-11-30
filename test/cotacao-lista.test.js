// Números do projeto só para o Gerente, o Diretor e o ADM; Financeiro e Suprimentos não veem
// projetos. Suprimentos só vê a lista quando o Gerente pede a cotação (pode pedir várias vezes).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.AUTH_MODE = 'dev';
process.env.PGLITE_DIR = 'memory://';
process.env.DB_DRIVER = 'pglite';
process.env.ADMIN_EMAILS = 'rebecacarvalho.innomaker@gmail.com';
process.env.ROTINAS = 'off';
process.env.ANEXOS_DIR = './data/anexos-teste';

const { criarServidor } = await import('../src/server.js');
const { semear } = await import('../src/db/seed.js');

let base;
let servidor;
const P = {
  adm: 'rebecacarvalho.innomaker@gmail.com',
  gerente: 'gerente.teste@innomaker.test',
  sup: 'suprimentos.teste@innomaker.test',
  fin: 'financeiro.teste@innomaker.test',
  sol: 'solicitante.teste@innomaker.test',
};

before(async () => {
  await semear();
  ({ server: servidor } = await criarServidor());
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
});
after(() => new Promise((r) => servidor.close(r)));

async function chamar(email, metodo, url, dados) {
  const headers = { Cookie: `dev_email=${email}`, Accept: 'application/json' };
  if (metodo !== 'GET') {
    headers['Content-Type'] = 'application/json';
    headers['X-Request-Id'] = crypto.randomUUID();
  }
  const r = await fetch(base + url, { method: metodo, headers, body: dados ? JSON.stringify(dados) : undefined });
  const txt = await r.text();
  let corpo;
  try { corpo = JSON.parse(txt); } catch { corpo = txt; }
  return { status: r.status, corpo };
}
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.corpo)); return r.corpo; };
const ctx = {};

test('números só para Gerente, Diretor e ADM; Financeiro e Suprimentos não veem projetos', async () => {
  const doGerente = ok(await chamar(P.gerente, 'GET', '/api/projetos'));
  ctx.lava = doGerente.find((p) => p.codigo === 'PRJ-101');
  ctx.nab = doGerente.find((p) => p.codigo === 'PRJ-102');
  assert.ok(Number(ctx.lava.orcado) > 0);
  assert.equal(ok(await chamar(P.gerente, 'GET', `/api/projetos/${ctx.lava.id}`)).ve_numeros, true);
  assert.equal(ok(await chamar(P.adm, 'GET', `/api/projetos/${ctx.lava.id}`)).ve_numeros, true);
  // Quem está no grupo do projeto (funcionário) abre a lista e vê os preços dela, mas não vê
  // revisões, teto, voucher nem o resumo do projeto.
  const doResp = ok(await chamar(P.sol, 'GET', `/api/projetos/${ctx.lava.id}`));
  assert.equal(doResp.ve_numeros, false);
  assert.equal(doResp.pode_editar, false);
  assert.equal(doResp.funcionario, true);
  assert.equal(doResp.fechamentos.length, 0);
  assert.equal(doResp.teto, null);
  assert.equal(doResp.responsavel_nome, undefined); // o centro de custo não tem mais Responsável
  assert.equal(doResp.fechamento_vigente.total, null);
  const mats = ok(await chamar(P.sol, 'GET', `/api/projetos/${ctx.lava.id}/materiais`));
  assert.ok(mats.length && mats.every((m) => m.preco !== null && m.total !== null));
  assert.equal((await chamar(P.sol, 'GET', `/api/projetos/${ctx.lava.id}/resumo`)).status, 403);
  // Suprimentos e Financeiro: nada de projetos.
  for (const quem of [P.sup, P.fin]) {
    assert.ok(!ok(await chamar(quem, 'GET', '/api/projetos')).some((p) => p.id === ctx.lava.id));
    assert.equal((await chamar(quem, 'GET', `/api/projetos/${ctx.lava.id}/materiais`)).status, 403);
  }
});

test('funcionário inclui material (o Gerente é avisado) e mexe só no que incluiu; não fecha a lista', async () => {
  // O Gerente inclui com preço.
  const doGerente = ok(await chamar(P.gerente, 'POST', `/api/projetos/${ctx.nab.id}/materiais`, {
    lista: 'PREVISTA', importacao: 'NAC', categoria: 'Elétrica', nome: 'Relé 12V', quantidade: 4, unidade: 'un', preco: 9.9,
  }), 201);
  assert.equal(Number(doGerente.preco), 9.9);
  // O funcionário (grupo do projeto) inclui material, com preço e link de sugestão; o Gerente é avisado.
  const doSol = ok(await chamar(P.sol, 'POST', `/api/projetos/${ctx.lava.id}/materiais`, {
    lista: 'NAO_PREVISTA', importacao: 'NAC', categoria: 'Elétrica', nome: 'Borne 4mm', quantidade: 10, unidade: 'un', preco: 5, frete: 3,
    link: 'https://loja.exemplo/borne',
  }), 201);
  assert.equal(Number(doSol.preco), 5);
  assert.equal(doSol.link, 'https://loja.exemplo/borne');
  ctx.borne = doSol;
  assert.ok(ok(await chamar(P.gerente, 'GET', '/api/notificacoes')).some((a) => a.titulo.includes('Borne 4mm')));
  // Não mexe no material de outra pessoa; o que ele incluiu, edita.
  const doGer = ok(await chamar(P.gerente, 'POST', `/api/projetos/${ctx.lava.id}/materiais`, {
    lista: 'NAO_PREVISTA', importacao: 'NAC', categoria: 'Elétrica', nome: 'Canaleta 30x30', quantidade: 2, unidade: 'un', preco: 20,
  }), 201);
  ctx.canaleta = doGer;
  assert.equal((await chamar(P.sol, 'PUT', `/api/materiais/${doGer.id}`, { ...doGer, motivo: 'teste', versao: doGer.versao })).status, 403);
  assert.equal((await chamar(P.sol, 'POST', `/api/materiais/${doGer.id}/situacao`, { ativo: false, motivo: 'teste', versao: doGer.versao })).status, 403);
  ctx.borne = ok(await chamar(P.sol, 'PUT', `/api/materiais/${doSol.id}`, { ...doSol, quantidade: 12, motivo: 'Ajuste', versao: doSol.versao }));
  // Fechar a lista prevista é só do Gerente e do Diretor.
  assert.equal((await chamar(P.sol, 'POST', `/api/projetos/${ctx.lava.id}/fechamentos`, {})).status, 403);
});

test('Gerente pede a cotação; Suprimentos cota e conclui; o Gerente usa os preços e pode pedir de novo', async () => {
  // Quem não é Gerente/Diretor não pede.
  assert.equal((await chamar(P.sol, 'POST', `/api/projetos/${ctx.nab.id}/cotacoes-lista`, { lista: 'PREVISTA' })).status, 403);
  const cl = ok(await chamar(P.gerente, 'POST', `/api/projetos/${ctx.nab.id}/cotacoes-lista`, { lista: 'PREVISTA', observacoes: 'Urgente' }), 201);
  // Uma aberta por vez.
  assert.equal((await chamar(P.gerente, 'POST', `/api/projetos/${ctx.nab.id}/cotacoes-lista`, { lista: 'PREVISTA' })).status, 409);
  // Suprimentos vê o pedido e a lista, sem os preços do orçamento.
  const abertas = ok(await chamar(P.sup, 'GET', '/api/cotacoes-lista'));
  assert.ok(abertas.some((x) => x.id === cl.id));
  const det = ok(await chamar(P.sup, 'GET', `/api/cotacoes-lista/${cl.id}`));
  assert.ok(det.itens.length >= 2);
  assert.ok(det.itens.every((i) => !('preco' in i)));
  assert.equal((await chamar(P.fin, 'GET', `/api/cotacoes-lista/${cl.id}`)).status, 403);
  // Concluir sem cotar nada é recusado; cota e conclui.
  assert.equal((await chamar(P.sup, 'POST', `/api/cotacoes-lista/${cl.id}/concluir`, { versao: det.versao })).status, 400);
  ok(await chamar(P.sup, 'PUT', `/api/cotacoes-lista/${cl.id}/itens`, {
    itens: det.itens.map((i, n) => ({ material_id: i.material_id, unitario: 10 + n, frete: 2, fornecedor: 'Loja Teste', prazo_dias: 5 })),
  }));
  const det2 = ok(await chamar(P.sup, 'GET', `/api/cotacoes-lista/${cl.id}`));
  ok(await chamar(P.sup, 'POST', `/api/cotacoes-lista/${cl.id}/concluir`, { versao: det2.versao }));
  const avisos = ok(await chamar(P.gerente, 'GET', '/api/notificacoes'));
  assert.ok(avisos.some((a) => a.titulo.includes('cotação da lista concluída')));
  // O Gerente vê a última cotação de cada material e usa os preços (lista do NAB em edição).
  const hist = ok(await chamar(P.gerente, 'GET', `/api/projetos/${ctx.nab.id}/cotacoes-lista`));
  assert.equal(hist.ultimas.length, det.itens.length);
  assert.equal((await chamar(P.sol, 'POST', `/api/cotacoes-lista/${cl.id}/aplicar`, {})).status, 403);
  const ap = ok(await chamar(P.gerente, 'POST', `/api/cotacoes-lista/${cl.id}/aplicar`, {}));
  assert.equal(ap.aplicados, det.itens.length);
  const mats = ok(await chamar(P.gerente, 'GET', `/api/projetos/${ctx.nab.id}/materiais`));
  assert.ok(mats.filter((m) => m.lista === 'PREVISTA' && m.ativo).every((m) => Number(m.preco) >= 10));
  // Pode pedir de novo depois de concluída.
  const outra = ok(await chamar(P.gerente, 'POST', `/api/projetos/${ctx.nab.id}/cotacoes-lista`, { lista: 'TODAS' }), 201);
  ok(await chamar(P.gerente, 'POST', `/api/cotacoes-lista/${outra.id}/cancelar`, { motivo: 'Pedido em duplicidade' }));
});

test('funcionário pede cotação: fica com o Gerente, que tira materiais e envia; material em cotação não entra em outro pedido', async () => {
  const ids = [ctx.borne.id, ctx.canaleta.id];
  const cl = ok(await chamar(P.sol, 'POST', `/api/projetos/${ctx.lava.id}/cotacoes-lista`, { materiais: ids, observacoes: 'Para a montagem' }), 201);
  assert.equal(cl.estado, 'AGUARDANDO_GERENTE');
  // Só o Gerente é avisado; Suprimentos ainda não vê o pedido.
  assert.ok(ok(await chamar(P.gerente, 'GET', '/api/notificacoes')).some((a) => a.titulo.includes('pediu cotação de 2 materiais')));
  assert.ok(!ok(await chamar(P.sup, 'GET', '/api/cotacoes-lista')).some((x) => x.id === cl.id));
  // Material que está sendo cotado não entra em outro pedido (nem do Gerente).
  assert.equal((await chamar(P.gerente, 'POST', `/api/projetos/${ctx.lava.id}/cotacoes-lista`, { materiais: [ctx.borne.id] })).status, 409);
  // O funcionário vê só os pedidos dele; o Gerente vê todos.
  const doSol = ok(await chamar(P.sol, 'GET', `/api/projetos/${ctx.lava.id}/cotacoes-lista`));
  assert.ok(doSol.pedidos.every((x) => x.solicitado_por === cl.solicitado_por));
  assert.ok(doSol.em_cotacao.some((x) => x.material_id === ctx.borne.id));
  // O funcionário não decide; o Gerente tira a canaleta e envia.
  assert.equal((await chamar(P.sol, 'POST', `/api/cotacoes-lista/${cl.id}/decisao`, { resultado: 'APROVADO', materiais: ids, versao: cl.versao })).status, 403);
  assert.equal((await chamar(P.gerente, 'POST', `/api/cotacoes-lista/${cl.id}/decisao`, { resultado: 'APROVADO', materiais: [999999], versao: cl.versao })).status, 400);
  const env = ok(await chamar(P.gerente, 'POST', `/api/cotacoes-lista/${cl.id}/decisao`, {
    resultado: 'APROVADO', materiais: [ctx.borne.id], observacoes: 'Para a montagem (só o borne)', versao: cl.versao,
  }));
  assert.equal(env.estado, 'ABERTA');
  const det = ok(await chamar(P.sup, 'GET', `/api/cotacoes-lista/${cl.id}`));
  assert.deepEqual(det.itens.map((i) => i.material_id), [ctx.borne.id]);
  assert.equal(det.itens[0].link_referencia, 'https://loja.exemplo/borne');
  assert.equal(det.observacoes, 'Para a montagem (só o borne)');
  assert.ok(ok(await chamar(P.sol, 'GET', '/api/notificacoes')).some((a) => a.titulo.includes('enviado a Suprimentos')));
  // A canaleta saiu do pedido: pode ser pedida de novo. O Gerente recusa esse outro pedido.
  const cl2 = ok(await chamar(P.sol, 'POST', `/api/projetos/${ctx.lava.id}/cotacoes-lista`, { materiais: [ctx.canaleta.id] }), 201);
  assert.equal((await chamar(P.gerente, 'POST', `/api/cotacoes-lista/${cl2.id}/decisao`, { resultado: 'RECUSADO', versao: cl2.versao })).status, 400);
  ok(await chamar(P.gerente, 'POST', `/api/cotacoes-lista/${cl2.id}/decisao`, { resultado: 'RECUSADO', motivo: 'Já temos em estoque', versao: cl2.versao }));
  // Quem pediu cancela o seu pedido.
  ok(await chamar(P.sol, 'POST', `/api/cotacoes-lista/${cl.id}/cancelar`, { motivo: 'Não precisa mais' }));
});

test('pedido de compra do funcionário passa pelo Gerente, mesmo o previsto já aprovado', async () => {
  const mats = ok(await chamar(P.sol, 'GET', `/api/projetos/${ctx.lava.id}/materiais`));
  const previsto = mats.find((m) => m.lista === 'PREVISTA' && m.ativo && !m.item_id);
  const ped = ok(await chamar(P.sol, 'POST', '/api/pedidos', {
    centro_id: ctx.lava.id, materiais: [{ material_id: previsto.id }, { material_id: ctx.borne.id }],
  }), 201);
  const [i1, i2] = ped.itens;
  assert.equal(i1.tipo, 'PREVISTO');
  assert.equal(i1.estado, 'AGUARDANDO_NECESSIDADE');
  // O não previsto cadastrado o funcionário também pede (passa pelo Gerente).
  assert.equal(i2.tipo, 'NAO_PREVISTO');
  assert.equal(i2.estado, 'AGUARDANDO_NECESSIDADE');
});
