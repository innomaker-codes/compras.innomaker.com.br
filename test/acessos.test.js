// Regras de acesso decididas em 08/12/2026 ("corrija tudo"):
// 1. Quem pediu nunca aprova o próprio pedido: sobe um nível (Gerente pediu → Diretor, sem o atalho da
//    alçada; Diretor pediu, ou Gerente e Diretor são a mesma pessoa → ADM). O substituto também não.
// 2. Cada um vê os seus: Gerente, Diretor e substituto veem pedidos, compras e números só dos centros de
//    que cuidam (não ganham a área Consulta). Suprimentos, Financeiro, Consulta e ADM veem todos.
// 3. O botão de reembolso só para quem pode pedir; o substituto abre o reembolso que aprova.
// 4. Perfis Aprovador e Só leitura do Financeiro não pagam, não anulam e não mexem em voucher.
// 5. ADM › Acessos: a tabela de grupos sai do mapa do login; Solicitação e Minhas não são extras.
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
const { obterBanco } = await import('../src/db/index.js');

let base;
let servidor;
let db;
const P = {
  adm: 'rebecacarvalho.innomaker@gmail.com',
  gerente: 'gerente.teste@innomaker.test',
  diretora: 'diretora.teste@innomaker.test',
  sup: 'suprimentos.teste@innomaker.test',
  fin: 'financeiro.teste@innomaker.test',
  est: 'estoque.teste@innomaker.test',
  sol: 'solicitante.teste@innomaker.test',
};
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64');

before(async () => {
  await semear();
  ({ server: servidor } = await criarServidor());
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
  db = await obterBanco();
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
const idDe = async (email) => (await db.query('select id from usuarios where lower(email) = $1', [email])).rows[0].id;
const item = { nome: 'Fita isolante', categoria: 'Consumíveis', unidade: 'un', quantidade: 2, preco_estimado: 10, frete: 0, link_referencia: 'https://loja.exemplo/fita', descricao: 'Para teste', data_desejada: '2030-02-01', prioridade: 'MEDIA' };
const centroManutencao = async () => ok(await chamar(P.sol, 'GET', '/api/centros')).find((c) => c.nome === 'Manutenção');
const decidir = (email, it, resultado = 'APROVADO') => chamar(email, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: it.id, versao: it.versao, resultado }] });
const naFila = async (email, itemId) => ok(await chamar(email, 'GET', '/api/aprovacoes')).itens.some((x) => x.id === itemId);

// Suprimentos cota o item e envia para a aprovação da cotação.
async function cotarEEnviar(itemId, unitario) {
  const forn = ok(await chamar(P.sup, 'GET', '/api/fornecedores'))[0];
  const cot = ok(await chamar(P.sup, 'POST', `/api/itens/${itemId}/cotacoes`, { fornecedor_id: forn.id, unitario, frete: 0, prazo_dias: 2 }), 201);
  const det = ok(await chamar(P.sup, 'GET', `/api/itens/${itemId}`));
  ok(await chamar(P.sup, 'POST', `/api/itens/${itemId}/enviar-aprovacao`, { cotacao_id: cot.id, justificativa: 'Menor preço', versao: det.versao }));
  return ok(await chamar(P.sup, 'GET', `/api/itens/${itemId}`));
}

test('Gerente que pede: a cotação vai para o Diretor, sem o atalho da alçada', async () => {
  ok(await chamar(P.adm, 'PUT', '/api/configuracoes/alcada_diretor_valor', { valor: 1000, motivo: 'Teste' }));
  try {
    const manut = await centroManutencao();
    const ped = ok(await chamar(P.gerente, 'POST', '/api/pedidos', { centro_id: manut.id, itens: [{ ...item, nome: 'Pedido do Gerente' }] }), 201);
    const it = await cotarEEnviar(ped.itens[0].id, 100); // 2 × 100 = 200, dentro da alçada
    assert.equal(it.estado, 'AGUARDANDO_GESTOR');
    // O Gerente não vê nem decide o que ele mesmo pediu.
    assert.equal(await naFila(P.gerente, it.id), false);
    const proprio = await decidir(P.gerente, it);
    assert.equal(proprio.status, 403);
    assert.match(proprio.corpo.erro || proprio.corpo.message || JSON.stringify(proprio.corpo), /quem pediu não aprova/i);
    // Quem aprova é a Diretora, e a aprovação dela fecha a cotação (não volta para outra etapa).
    assert.equal(await naFila(P.diretora, it.id), true);
    ok(await decidir(P.diretora, it));
    const fim = ok(await chamar(P.diretora, 'GET', `/api/itens/${it.id}`));
    assert.equal(fim.estado, 'APROVADO');
    assert.ok(fim.decisoes.some((d) => /Quem pediu é o Gerente/.test(d.motivo || '')));
    // O Início da Diretora não conta mais o item; o do Gerente nunca contou.
    assert.equal(ok(await chamar(P.gerente, 'GET', '/api/painel')).pendencias.aprovacoes_compras, ok(await chamar(P.gerente, 'GET', '/api/aprovacoes')).itens.length);
  } finally {
    ok(await chamar(P.adm, 'PUT', '/api/configuracoes/alcada_diretor_valor', { valor: 0, motivo: 'Fim do teste' }));
  }
});

test('Diretora que pede: o Gerente aprova a necessidade e a cotação; a etapa do Diretor vai para o ADM', async () => {
  const manut = await centroManutencao();
  const ped = ok(await chamar(P.diretora, 'POST', '/api/pedidos', { centro_id: manut.id, itens: [{ ...item, nome: 'Pedido da Diretora' }] }), 201);
  const nec = ped.itens[0];
  assert.equal(nec.estado, 'AGUARDANDO_NECESSIDADE');
  ok(await decidir(P.gerente, nec));
  let it = await cotarEEnviar(nec.id, 50);
  ok(await decidir(P.gerente, it));
  it = ok(await chamar(P.gerente, 'GET', `/api/itens/${it.id}`));
  assert.equal(it.estado, 'AGUARDANDO_DIRETOR');
  assert.equal(await naFila(P.diretora, it.id), false);
  assert.equal((await decidir(P.diretora, it)).status, 403);
  assert.equal(await naFila(P.adm, it.id), true);
  ok(await decidir(P.adm, it));
  assert.equal(ok(await chamar(P.adm, 'GET', `/api/itens/${it.id}`)).estado, 'APROVADO');
});

test('substituto não aprova o que ele mesmo pediu; o titular continua aprovando', async () => {
  const manut = await centroManutencao();
  const hoje = new Date().toISOString().slice(0, 10);
  const d = ok(await chamar(P.gerente, 'POST', '/api/substitutos', { substituto_id: await idDe(P.est), inicio: hoje, fim: '2030-12-31', motivo: 'Férias' }), 201);
  try {
    const ped = ok(await chamar(P.est, 'POST', '/api/pedidos', { centro_id: manut.id, itens: [{ ...item, nome: 'Pedido do substituto' }] }), 201);
    const it = ped.itens[0];
    assert.equal(it.estado, 'AGUARDANDO_NECESSIDADE');
    assert.equal(await naFila(P.est, it.id), false);
    assert.equal((await decidir(P.est, it)).status, 403);
    ok(await decidir(P.gerente, it));
  } finally {
    ok(await chamar(P.gerente, 'POST', `/api/substitutos/${d.id}/encerrar`, {}));
  }
});

test('reembolso: o botão é só de quem pode pedir; o substituto abre o reembolso que aprova', async () => {
  assert.equal(ok(await chamar(P.sol, 'GET', '/api/painel')).papeis.pede_reembolso, false);
  assert.equal(ok(await chamar(P.gerente, 'GET', '/api/painel')).papeis.pede_reembolso, true);
  const lava = ok(await chamar(P.gerente, 'GET', '/api/projetos')).find((p) => p.codigo === 'PRJ-101');
  const doc = ok(await chamar(P.gerente, 'POST', '/api/documentos', { tipo: 'COMPROVANTE', nome: 'taxi.pdf', conteudo: PDF }), 201);
  const r = ok(await chamar(P.gerente, 'POST', '/api/reembolsos', {
    centro_id: lava.id, favorecido_id: await idDe(P.gerente), despesas: [{ data: '2026-01-05', descricao: 'Táxi', categoria: 'Transporte', valor: 40, documento_id: doc.id }],
  }), 201);
  // Pedido pelo Gerente: aprova a Diretora. O substituto dela (aqui alguém sem área nenhuma, para o
  // banco não liberar o anexo por área) abre o reembolso, pode decidir e baixa o comprovante.
  assert.equal((await chamar(P.sol, 'GET', `/api/reembolsos/${r.id}`)).status, 403);
  assert.equal((await chamar(P.sol, 'GET', `/api/documentos/${doc.id}`)).status >= 400, true);
  const hoje = new Date().toISOString().slice(0, 10);
  const d = ok(await chamar(P.diretora, 'POST', '/api/substitutos', { substituto_id: await idDe(P.sol), inicio: hoje, fim: '2030-12-31', motivo: 'Férias' }), 201);
  try {
    const visto = ok(await chamar(P.sol, 'GET', `/api/reembolsos/${r.id}`));
    assert.equal(visto.pode_aprovar, true);
    assert.equal((await chamar(P.sol, 'GET', `/api/documentos/${doc.id}`)).status, 200);
  } finally {
    ok(await chamar(P.diretora, 'POST', `/api/substitutos/${d.id}/encerrar`, {}));
  }
  assert.equal((await chamar(P.sol, 'GET', `/api/reembolsos/${r.id}`)).status, 403);
});

test('Gerente recebe Consulta geral de pedidos e compras, com aprovações e gestão restritas aos seus centros', async () => {
  const adm = await idDe(P.adm);
  const alheio = ok(await chamar(P.adm, 'POST', '/api/centros', { tipo: 'AREA', nome: 'Diretoria Alheia', gerente_id: adm, diretor_id: adm }), 201);
  const manut = await centroManutencao();
  const pedAlheio = ok(await chamar(P.sol, 'POST', '/api/pedidos', { centro_id: alheio.id, itens: [{ ...item, nome: 'Item de centro alheio' }] }), 201);
  const pedMeu = ok(await chamar(P.sol, 'POST', '/api/pedidos', { centro_id: manut.id, itens: [{ ...item, nome: 'Item do centro do Gerente' }] }), 201);

  assert.ok(ok(await chamar(P.gerente, 'GET', '/api/me')).usuario?.permissoes?.includes('consulta'));
  ok(await chamar(P.gerente, 'GET', `/api/pedidos/${pedMeu.id}`));
  ok(await chamar(P.gerente, 'GET', `/api/pedidos/${pedAlheio.id}`));
  const lista = ok(await chamar(P.gerente, 'GET', '/api/pedidos?escopo=todos'));
  assert.ok(lista.some((p) => p.id === pedMeu.id) && lista.some((p) => p.id === pedAlheio.id));
  const busca = ok(await chamar(P.gerente, 'GET', `/api/busca?q=${encodeURIComponent(pedAlheio.codigo)}`));
  assert.ok(busca.some((x) => x.link === `pedido?id=${pedAlheio.id}`));
  // Consulta geral para quem gerencia ou dirige; funcionário sem vínculo não abre.
  const itens = ok(await chamar(P.gerente, 'GET', '/api/consulta/itens'));
  assert.ok(itens.some((x) => x.id === pedMeu.itens[0].id) && itens.some((x) => x.id === pedAlheio.itens[0].id));
  assert.equal((await chamar(P.sol, 'GET', '/api/consulta/itens')).status, 403);
  // Consulta permite ler compras; a operação de comprar continua com Suprimentos.
  ok(await chamar(P.gerente, 'GET', '/api/compras'));
  assert.equal((await chamar(P.gerente, 'GET', '/api/comprar')).status, 403);
  // A camada de compras acompanha a Consulta geral.
  const cal = ok(await chamar(P.gerente, 'GET', '/api/calendario/geral?mes=2030-02'));
  const titulos = cal.eventos.filter((e) => e.camada === 'COMPRAS').map((e) => e.titulo);
  assert.ok(titulos.includes('Item do centro do Gerente') && titulos.includes('Item de centro alheio'));
  // Suprimentos e Financeiro veem todos.
  ok(await chamar(P.sup, 'GET', `/api/pedidos/${pedAlheio.id}`));
  ok(await chamar(P.fin, 'GET', `/api/pedidos/${pedAlheio.id}`));
  const doSup = ok(await chamar(P.sup, 'GET', '/api/calendario/geral?mes=2030-02')).eventos.map((e) => e.titulo);
  assert.ok(doSup.includes('Item de centro alheio'));
  // Números do centro (dashboard): quem cuida, o Financeiro e o ADM; o Gerente não vê o centro alheio
  // e Suprimentos (que vê os pedidos) não vê os números.
  ok(await chamar(P.gerente, 'GET', `/api/dashboard/projetos/${manut.id}`));
  assert.equal((await chamar(P.gerente, 'GET', `/api/dashboard/projetos/${alheio.id}`)).status, 403);
  ok(await chamar(P.fin, 'GET', `/api/dashboard/projetos/${alheio.id}`));
  assert.equal((await chamar(P.sup, 'GET', `/api/dashboard/projetos/${alheio.id}`)).status, 403);
});

test('substituto vê os pedidos e os números dos centros do titular enquanto substitui', async () => {
  const manut = await centroManutencao();
  const ped = ok(await chamar(P.sol, 'POST', '/api/pedidos', { centro_id: manut.id, itens: [{ ...item, nome: 'Visto pelo substituto' }] }), 201);
  assert.equal((await chamar(P.sol, 'GET', `/api/dashboard/projetos/${manut.id}`)).status, 403);
  assert.ok(!ok(await chamar(P.sol, 'GET', '/api/me')).usuario.permissoes.includes('consulta'));
  const hoje = new Date().toISOString().slice(0, 10);
  const d = ok(await chamar(P.gerente, 'POST', '/api/substitutos', { substituto_id: await idDe(P.sol), inicio: hoje, fim: '2030-12-31', motivo: 'Férias' }), 201);
  try {
    ok(await chamar(P.sol, 'GET', `/api/pedidos/${ped.id}`));
    ok(await chamar(P.sol, 'GET', `/api/dashboard/projetos/${manut.id}`));
    assert.equal(ok(await chamar(P.sol, 'GET', '/api/painel')).papeis.aprova, true);
    assert.ok(ok(await chamar(P.sol, 'GET', '/api/me')).usuario.permissoes.includes('consulta'));
  } finally {
    ok(await chamar(P.gerente, 'POST', `/api/substitutos/${d.id}/encerrar`, {}));
  }
  assert.equal((await chamar(P.sol, 'GET', `/api/dashboard/projetos/${manut.id}`)).status, 403);
  assert.ok(!ok(await chamar(P.sol, 'GET', '/api/me')).usuario.permissoes.includes('consulta'));
});

test('perfis Aprovador e Só leitura do Financeiro olham, mas não pagam, não anulam e não mexem em voucher', async () => {
  const fin = await idDe(P.fin);
  try {
    for (const perfil of ['CONSULTA', 'APROVADOR']) {
      await db.query(`insert into fin_cfg_perfis (usuario_id, perfil) values ($1, $2)
        on conflict (usuario_id) do update set perfil = excluded.perfil`, [fin, perfil]);
      assert.equal(ok(await chamar(P.fin, 'GET', '/api/painel')).papeis.fin_grava, false, perfil);
      for (const [metodo, url] of [
        ['POST', '/api/compras/999999/pagamentos'], ['POST', '/api/pagamentos/999999/anular'],
        ['POST', '/api/reembolsos/999999/pagamentos'], ['POST', '/api/reembolsos/999999/estorno'],
        ['PUT', '/api/vouchers/999999'],
      ]) {
        const r = await chamar(P.fin, metodo, url, {});
        assert.equal(r.status, 403, `${perfil} ${url}`);
      }
      // Olhar continua liberado.
      ok(await chamar(P.fin, 'GET', '/api/reembolsos?aba=todos'));
    }
    const msg = (await chamar(P.fin, 'POST', '/api/pagamentos/999999/anular', {})).corpo;
    assert.match(JSON.stringify(msg), /Aprovador/);
    await db.query("update fin_cfg_perfis set perfil = 'CONSULTA' where usuario_id = $1", [fin]);
    assert.match(JSON.stringify((await chamar(P.fin, 'POST', '/api/pagamentos/999999/anular', {})).corpo), /Só leitura/);
  } finally {
    await db.query('delete from fin_cfg_perfis where usuario_id = $1', [fin]);
  }
  assert.equal(ok(await chamar(P.fin, 'GET', '/api/painel')).papeis.fin_grava, true);
});

test('ADM › Acessos: grupos do login são consultados e permissões extras são recusadas', async () => {
  const g = ok(await chamar(P.adm, 'GET', '/api/usuarios/grupos'));
  const porGrupo = Object.fromEntries(g.grupos.map((x) => [x.grupo, x.areas]));
  assert.deepEqual(porGrupo.Grupo_Manutencao, ['manutencao']);
  assert.ok(porGrupo.Grupo_Funcionarios.includes('solicitacao'));
  assert.ok(!g.grupos.some((x) => /teste/i.test(x.grupo)));
  assert.deepEqual(g.areasDeTodos, ['solicitacao', 'minhas']);
  const est = ok(await chamar(P.adm, 'GET', '/api/usuarios')).find((u) => u.email === P.est);
  const recusado = await chamar(P.adm, 'PUT', `/api/usuarios/${est.id}`, {
    nome: est.nome, ativo: true, permissoes: ['solicitacao', 'minhas', 'estoque'], versao: est.versao, motivo: 'Teste das extras',
  });
  assert.equal(recusado.status, 400);
  assert.match(recusado.corpo.erro, /grupos do login/);
  const salvo = ok(await chamar(P.adm, 'PUT', `/api/usuarios/${est.id}`, {
    nome: est.nome, ativo: true, versao: est.versao, motivo: 'Atualizar cadastro sem alterar grupos',
  }));
  assert.deepEqual(salvo.grupos, est.grupos);
  assert.deepEqual(salvo.permissoes, []);
  // A listagem do ADM reflete a Consulta concedida pelo papel de Gerente.
  const ger = ok(await chamar(P.adm, 'GET', '/api/usuarios')).find((u) => u.email === P.gerente);
  assert.ok(ger.efetivas.includes('consulta'));
});

test('Início: reembolsos a aprovar do Financeiro contam só os que ele aprova', async () => {
  const p = ok(await chamar(P.fin, 'GET', '/api/painel')).pendencias;
  const todos = Number((await db.query("select count(*)::int as n from reembolsos where estado = 'AGUARDANDO_APROVACAO'")).rows[0].n);
  assert.ok(todos > 0, 'há reembolsos esperando o Gerente ou o Diretor');
  assert.ok(p.reembolsos_aprovar < todos);
});

// Inventário para todos (09/12/2026): quem não é do Estoque nem de Suprimentos vê o que há, onde está e
// as movimentações, mas não vê valores nem altera nada.
test('Inventário: todos consultam sem valores; Estoque e Suprimentos veem o valor e alteram', async () => {
  const local = ok(await chamar(P.est, 'GET', '/api/locais')).find((l) => l.ativo);
  const item = ok(await chamar(P.est, 'POST', '/api/estoque', {
    classificacao: 'CON', nome: 'Parafuso do teste de acesso', categoria: 'Ferramentas', unidade: 'un', quantidade: 5, unitario: 12.5, local_id: local.id,
  }), 201).criados[0];
  const outro = ok(await chamar(P.est, 'GET', '/api/locais')).find((l) => l.ativo && l.id !== local.id);
  const centro = ok(await chamar(P.adm, 'GET', '/api/centros')).find((c) => c.ativo);
  for (const quem of [P.sol, P.fin]) {
    const lista = ok(await chamar(quem, 'GET', '/api/estoque'));
    const daLista = lista.find((e) => e.id === item.id);
    assert.ok(daLista, quem);
    assert.ok(lista.every((e) => !('unitario' in e)), `${quem}: lista sem valor`);
    assert.equal(Number(daLista.saldo), 5);
    const ficha = ok(await chamar(quem, 'GET', `/api/estoque/${item.id}`));
    assert.ok(!('unitario' in ficha), `${quem}: ficha sem valor`);
    assert.equal(ficha.local_id, local.id);
    assert.ok(ficha.movimentos.some((m) => m.tipo === 'ENTRADA'));
    assert.ok(Array.isArray(ficha.transferencias));
    // O resumo (só valores) e o histórico (guarda o valor antes e depois) ficam fechados.
    assert.equal((await chamar(quem, 'GET', '/api/estoque/resumo')).status, 403);
    assert.equal((await chamar(quem, 'GET', `/api/historico/estoque/${item.id}`)).status, 403);
    // Excel sem a coluna do valor.
    const csv = (await chamar(quem, 'GET', '/api/exportar/estoque')).corpo;
    assert.ok(csv.includes(item.codigo) && !csv.includes('Valor unitário'), `${quem}: Excel sem valor`);
    // Nada altera.
    const v = ficha.versao;
    assert.equal((await chamar(quem, 'POST', '/api/estoque', { classificacao: 'CON', nome: 'X', categoria: 'Ferramentas', unidade: 'un', quantidade: 1, local_id: local.id })).status, 403);
    assert.equal((await chamar(quem, 'PUT', `/api/estoque/${item.id}`, { local_id: local.id, versao: v, nome: 'Outro nome', motivo: 'Tentativa' })).status, 403);
    assert.equal((await chamar(quem, 'PUT', `/api/estoque/${item.id}/imagem`, { imagem_id: null, versao: v })).status, 403);
    assert.equal((await chamar(quem, 'POST', `/api/estoque/${item.id}/transferir`, { local_id: outro.id, motivo: 'Tentativa', versao: v })).status, 403);
    assert.equal((await chamar(quem, 'POST', `/api/estoque/${item.id}/baixas`, { quantidade: 1, centro_id: centro.id, versao: v })).status, 403);
  }
  // A busca do topo acha o item para todos.
  assert.ok(ok(await chamar(P.sol, 'GET', `/api/busca?q=${encodeURIComponent(item.codigo)}`)).some((b) => b.tipo === 'Estoque' && b.link === `estoque-item?id=${item.id}`));
  // Estoque e Suprimentos veem o valor, o resumo, o histórico e o Excel completo.
  for (const quem of [P.est, P.sup, P.adm]) {
    assert.equal(Number(ok(await chamar(quem, 'GET', `/api/estoque/${item.id}`)).unitario), 12.5, quem);
    assert.ok(ok(await chamar(quem, 'GET', '/api/estoque')).find((e) => e.id === item.id).unitario != null, quem);
    ok(await chamar(quem, 'GET', '/api/estoque/resumo'));
    ok(await chamar(quem, 'GET', `/api/historico/estoque/${item.id}`));
    assert.ok((await chamar(quem, 'GET', '/api/exportar/estoque')).corpo.includes('Valor unitário'), quem);
  }
  // O item continua como estava.
  const depois = ok(await chamar(P.est, 'GET', `/api/estoque/${item.id}`));
  assert.equal(depois.nome, 'Parafuso do teste de acesso');
  assert.equal(Number(depois.saldo), 5);
});

// Locais de estoque no menu de Suprimentos (14/12/2026): Suprimentos também cria, edita e desativa; quem não é
// do Estoque nem de Suprimentos só consulta.
test('Locais de estoque: Suprimentos e Estoque gerenciam; os outros só consultam', async () => {
  assert.equal((await chamar(P.sol, 'POST', '/api/locais', { nome: 'Prateleira do solicitante' })).status, 403);
  const novo = ok(await chamar(P.sup, 'POST', '/api/locais', { nome: 'Prateleira de Suprimentos' }), 201);
  const lido = ok(await chamar(P.sol, 'GET', '/api/locais')).find((l) => l.id === novo.id);
  assert.ok(lido, 'todos consultam');
  ok(await chamar(P.sup, 'PUT', `/api/locais/${novo.id}`, { nome: 'Prateleira 2 de Suprimentos', versao: lido.versao, motivo: 'Renumerada' }));
  const editado = ok(await chamar(P.est, 'GET', '/api/locais')).find((l) => l.id === novo.id);
  assert.equal(editado.nome, 'Prateleira 2 de Suprimentos');
  ok(await chamar(P.sup, 'POST', `/api/locais/${novo.id}/situacao`, { ativo: false, versao: editado.versao, motivo: 'Saiu do almoxarifado' }));
  assert.equal(ok(await chamar(P.sup, 'GET', '/api/locais')).find((l) => l.id === novo.id).ativo, false);
});
