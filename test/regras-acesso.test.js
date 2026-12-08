// Regras pedidas em 12/11/2026:
// 1. Quem pede e é o Gerente do centro não aprova a si mesmo antes da cotação: essa etapa é dispensada.
//    Depois da cotação (e a etapa do Diretor), tudo continua normal.
// 2. Comprovante de pagamento de reembolso (dados bancários de quem recebe): só Financeiro e favorecido.
// 3. CPF/CNPJ e contatos de fornecedores: só Suprimentos e Financeiro.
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
  diretora: 'diretora.teste@innomaker.test',
  sup: 'suprimentos.teste@innomaker.test',
  fin: 'financeiro.teste@innomaker.test',
  sol: 'solicitante.teste@innomaker.test',
};
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64');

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
const anexo = async (email, tipo) => ok(await chamar(email, 'POST', '/api/documentos', { tipo, nome: `${tipo}.pdf`, conteudo: PDF }), 201);
const pessoas = async () => ok(await chamar(P.adm, 'GET', '/api/usuarios/opcoes'));
const item = { nome: 'Fita isolante', categoria: 'Consumíveis', unidade: 'un', quantidade: 2, preco_estimado: 10, frete: 0, link_referencia: 'https://loja.exemplo/fita', descricao: 'Para teste', data_desejada: '2030-02-01', prioridade: 'MEDIA' };

test('Gerente que pede na própria área pula a aprovação de necessidade e vai para a cotação', async () => {
  const manut = ok(await chamar(P.gerente, 'GET', '/api/centros')).find((c) => c.nome === 'Manutenção');
  const ped = ok(await chamar(P.gerente, 'POST', '/api/pedidos', { centro_id: manut.id, itens: [item] }), 201);
  const it = ped.itens[0];
  assert.equal(it.estado, 'NAO_ENVIADO');
  const det = ok(await chamar(P.gerente, 'GET', `/api/itens/${it.id}`));
  assert.ok(det.decisoes.some((d) => d.etapa === 'NECESSIDADE_GERENTE' && d.resultado === 'DISPENSADA'));
  // Outra pessoa pedindo no mesmo centro continua passando pelo Gerente.
  const outro = ok(await chamar(P.sol, 'POST', '/api/pedidos', { centro_id: manut.id, itens: [item] }), 201);
  assert.equal(outro.itens[0].estado, 'AGUARDANDO_NECESSIDADE');
});

test('Diretora que pede no projeto passa pelo Gerente antes da cotação (o Diretor não aprova a necessidade)', async () => {
  const prj = ok(await chamar(P.diretora, 'GET', '/api/projetos')).find((p) => p.codigo === 'PRJ-101');
  const mat = ok(await chamar(P.diretora, 'POST', `/api/projetos/${prj.id}/materiais`, {
    lista: 'NAO_PREVISTA', importacao: 'NAC', categoria: 'Elétrica', nome: 'Disjuntor extra', quantidade: 1, unidade: 'un', preco: 50,
  }), 201);
  const ped = ok(await chamar(P.diretora, 'POST', '/api/pedidos', { centro_id: prj.id, materiais: [{ material_id: mat.id }] }), 201);
  const it = ped.itens[0];
  assert.equal(it.estado, 'AGUARDANDO_NECESSIDADE');
  ok(await chamar(P.gerente, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: it.id, versao: it.versao, resultado: 'APROVADO' }] }));
  // Aprovado pelo Gerente, segue para a cotação; o Diretor aprova só depois, na cotação.
  assert.equal(ok(await chamar(P.diretora, 'GET', `/api/itens/${it.id}`)).estado, 'NAO_ENVIADO');
});

// Desde 08/12/2026 quem pediu nunca aprova o próprio pedido: sendo Gerente e Diretor, a cotação vai para o ADM.
test('Gerente e Diretor sendo a mesma pessoa: necessidade dispensada, e a cotação vai para o ADM', async () => {
  const gerente = (await pessoas()).find((p) => p.email === P.gerente);
  const centro = ok(await chamar(P.adm, 'POST', '/api/centros', { tipo: 'AREA', nome: 'Oficina Própria', gerente_id: gerente.id, diretor_id: gerente.id }), 201);
  const ped = ok(await chamar(P.gerente, 'POST', '/api/pedidos', { centro_id: centro.id, itens: [item] }), 201);
  const it = ped.itens[0];
  assert.equal(it.estado, 'NAO_ENVIADO');
  // Suprimentos cota e envia para aprovação: quem pediu não aprova; sobe para o ADM.
  const fornecedor = ok(await chamar(P.sup, 'GET', '/api/fornecedores'))[0];
  const cot = ok(await chamar(P.sup, 'POST', `/api/itens/${it.id}/cotacoes`, {
    fornecedor_id: fornecedor.id, unitario: 9, frete: 0, prazo_dias: 3, pagamento: 'Pix',
  }), 201);
  const atual = ok(await chamar(P.sup, 'GET', `/api/itens/${it.id}`));
  const env = await chamar(P.sup, 'POST', `/api/itens/${it.id}/enviar-aprovacao`, { cotacao_id: cot.id, versao: atual.versao, justificativa: 'Menor preço' });
  assert.ok([200, 201].includes(env.status), JSON.stringify(env.corpo));
  const aguardando = ok(await chamar(P.gerente, 'GET', `/api/itens/${it.id}`));
  assert.equal(aguardando.estado, 'AGUARDANDO_GESTOR');
  assert.ok(!ok(await chamar(P.gerente, 'GET', '/api/aprovacoes')).itens.some((x) => x.id === it.id));
  assert.equal((await chamar(P.gerente, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: it.id, versao: aguardando.versao, resultado: 'APROVADO' }] })).status, 403);
  assert.ok(ok(await chamar(P.adm, 'GET', '/api/aprovacoes')).itens.some((x) => x.id === it.id));
  ok(await chamar(P.adm, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: it.id, versao: aguardando.versao, resultado: 'APROVADO' }] }));
  assert.equal(ok(await chamar(P.adm, 'GET', `/api/itens/${it.id}`)).estado, 'APROVADO');
});

test('comprovante do pagamento do reembolso: só o Financeiro e quem recebe', async () => {
  const lista = await pessoas();
  const diretora = lista.find((p) => p.email === P.diretora);
  const prj = ok(await chamar(P.gerente, 'GET', '/api/projetos')).find((p) => p.codigo === 'PRJ-101');
  const doc = await anexo(P.gerente, 'COMPROVANTE');
  // O Gerente pede o reembolso para a Diretora (favorecida).
  const r = ok(await chamar(P.gerente, 'POST', '/api/reembolsos', {
    centro_id: prj.id, favorecido_id: diretora.id,
    despesas: [{ data: '2026-01-05', descricao: 'Táxi', categoria: 'Transporte', valor: 30, documento_id: doc.id }],
  }), 201);
  ok(await chamar(P.fin, 'POST', `/api/reembolsos/${r.id}/decisao`, { resultado: 'APROVADO', versao: r.versao }));
  const det = ok(await chamar(P.fin, 'GET', `/api/reembolsos/${r.id}`));
  const comp = await anexo(P.fin, 'COMPROVANTE');
  ok(await chamar(P.fin, 'POST', `/api/reembolsos/${r.id}/pagamentos`, { comprovante_id: comp.id, versao: det.versao }), 201);

  const doGerente = ok(await chamar(P.gerente, 'GET', `/api/reembolsos/${r.id}`));
  assert.equal(doGerente.estado, 'PAGO');
  assert.equal(doGerente.pagamentos.length, 1);
  assert.equal(doGerente.pagamentos[0].comprovante_id, undefined);
  // Bloqueado na rota e no banco (o RLS nem deixa o anexo aparecer: 404).
  assert.ok([403, 404].includes((await chamar(P.gerente, 'GET', `/api/documentos/${comp.id}`)).status));

  const daDiretora = ok(await chamar(P.diretora, 'GET', `/api/reembolsos/${r.id}`));
  assert.equal(daDiretora.pagamentos[0].comprovante_id, comp.id);
  assert.equal((await chamar(P.diretora, 'GET', `/api/documentos/${comp.id}`)).status, 200);
  assert.equal((await chamar(P.fin, 'GET', `/api/documentos/${comp.id}`)).status, 200);
});

test('aprovadores abrem comprovantes de despesas, inclusive compartilhados entre centros', async () => {
  const { obterBanco, comoUsuario } = await import('../src/db/index.js');
  const db = await obterBanco();
  const lista = await pessoas();
  const usuario = (email) => lista.find((p) => p.email === email).id;
  const prj = ok(await chamar(P.gerente, 'GET', '/api/projetos')).find((p) => p.codigo === 'PRJ-101');
  const doc = await anexo(P.gerente, 'COMPROVANTE');
  const r = ok(await chamar(P.gerente, 'POST', '/api/reembolsos', {
    centro_id: prj.id, favorecido_id: usuario(P.gerente),
    despesas: [{ data: '2026-01-05', descricao: 'Transporte para aprovação', categoria: 'Transporte', valor: 30, documento_id: doc.id }],
  }), 201);
  const detalhe = ok(await chamar(P.diretora, 'GET', `/api/reembolsos/${r.id}`));
  assert.equal(detalhe.pode_aprovar, true);
  assert.equal(detalhe.despesas[0].documento_nome, 'COMPROVANTE.pdf');
  assert.equal((await chamar(P.diretora, 'GET', `/api/documentos/${doc.id}`)).status, 200);
  assert.ok([403, 404].includes((await chamar(P.sol, 'GET', `/api/documentos/${doc.id}`)).status));

  // O arquivo continua ligado à primeira despesa, mas também comprova outra
  // despesa em um centro com outro gerente e diretor.
  const centro = ok(await chamar(P.adm, 'POST', '/api/centros', {
    tipo: 'AREA', nome: 'Centro comprovante compartilhado', gerente_id: usuario(P.sol), diretor_id: usuario(P.sup),
  }), 201);
  const outro = (await db.query(`insert into reembolsos
    (codigo, centro_id, solicitante_id, favorecido_id, estado)
    values ('REE-TESTE-COMPARTILHADO', $1, $2, $2, 'AGUARDANDO_APROVACAO') returning id`,
  [centro.id, usuario(P.gerente)])).rows[0];
  await db.query(`insert into reembolso_despesas (reembolso_id, data, descricao, categoria, valor, documento_id)
    values ($1, '2026-01-05', 'Despesa compartilhada', 'Transporte', 10, $2)`, [outro.id, doc.id]);
  assert.equal((await chamar(P.sol, 'GET', `/api/documentos/${doc.id}`)).status, 200);
  const visivel = await comoUsuario({ usuarioId: usuario(P.sol), areas: ['minhas'] },
    () => db.query('select id from documentos where id = $1', [doc.id]));
  assert.equal(visivel.rows.length, 1);
  const original = (await db.query('select entidade_id from documentos where id = $1', [doc.id])).rows[0];
  // Compras pagas por funcionário também usam a mesma referência de despesa.
  await db.query("update documentos set entidade = 'compra', entidade_id = null where id = $1", [doc.id]);
  assert.equal((await chamar(P.sol, 'GET', `/api/documentos/${doc.id}`)).status, 200);
  await db.query("update documentos set entidade = 'despesa', entidade_id = $2 where id = $1", [doc.id, original.entidade_id]);
  await db.query('delete from reembolso_despesas where reembolso_id = $1', [outro.id]);
  assert.ok([403, 404].includes((await chamar(P.sol, 'GET', `/api/documentos/${doc.id}`)).status));
  await db.query('delete from reembolsos where id = $1', [outro.id]);
  await db.query('delete from centros_custo where id = $1', [centro.id]);
});

test('CPF/CNPJ e contatos de fornecedores só para Suprimentos e Financeiro', async () => {
  const doSolicitante = ok(await chamar(P.sol, 'GET', '/api/fornecedores')).find((f) => f.nome === 'Náutica Exemplo');
  assert.ok(doSolicitante.nome);
  for (const campo of ['documento', 'email', 'telefone', 'contato', 'razao_social', 'observacoes']) {
    assert.ok(!(campo in doSolicitante), `solicitante não deve ver ${campo}`);
  }
  assert.ok(!('documento' in ok(await chamar(P.sol, 'GET', `/api/fornecedores/${doSolicitante.id}`))));
  assert.equal(ok(await chamar(P.sup, 'GET', '/api/fornecedores')).find((f) => f.nome === 'Náutica Exemplo').documento, '11222333000181');
  assert.equal(ok(await chamar(P.fin, 'GET', `/api/fornecedores/${doSolicitante.id}`)).documento, '11222333000181');
  // A busca por CNPJ não acha nada para quem não pode ver o documento.
  const busca = ok(await chamar(P.sol, 'GET', '/api/busca?q=11222333'));
  assert.ok(!busca.some((x) => x.tipo === 'Fornecedor'));
});

test('o Gerente que vai aprovar troca o centro do pedido inteiro, antes ou depois da cotação, mesmo indo para outro Gerente', async () => {
  const todos = await pessoas();
  const diretora = todos.find((p) => p.email === P.diretora);
  const gerente = todos.find((p) => p.email === P.gerente);
  // Área com outra pessoa como Gerente (a Diretora de Teste).
  const outra = ok(await chamar(P.adm, 'POST', '/api/centros', { tipo: 'AREA', nome: 'Área da Diretora', gerente_id: diretora.id, diretor_id: gerente.id }), 201);
  const manut = ok(await chamar(P.sol, 'GET', '/api/centros')).find((c) => c.nome === 'Manutenção');
  const ped = ok(await chamar(P.sol, 'POST', '/api/pedidos', { centro_id: manut.id, itens: [item, { ...item, nome: 'Lixa 120' }] }), 201);
  const [a, b] = ped.itens;
  assert.equal(a.estado, 'AGUARDANDO_NECESSIDADE');
  // Só o Gerente do centro atual troca.
  assert.equal((await chamar(P.sup, 'POST', '/api/itens/centro', { itens: [{ item_id: a.id, versao: a.versao }], centro_id: outra.id, motivo: 'Tentativa de troca' })).status, 403);
  // Antes da cotação: o pedido inteiro vai para a outra área e para a outra Gerente.
  ok(await chamar(P.gerente, 'POST', '/api/itens/centro', { itens: [{ item_id: a.id, versao: a.versao }, { item_id: b.id, versao: b.versao }], centro_id: outra.id, motivo: 'É da outra área' }));
  const filaDir = ok(await chamar(P.diretora, 'GET', '/api/aprovacoes')).itens;
  assert.ok([a.id, b.id].every((x) => filaDir.some((i) => i.id === x && i.estado === 'AGUARDANDO_NECESSIDADE' && i.centro_id === outra.id)));
  assert.ok(!ok(await chamar(P.gerente, 'GET', '/api/aprovacoes')).itens.some((i) => [a.id, b.id].includes(i.id)));
  assert.ok(ok(await chamar(P.sol, 'GET', '/api/notificacoes')).some((n) => /centro de custo trocado/i.test(n.titulo)));
  // A nova Gerente aprova a necessidade; Suprimentos cota; o item chega a ela na aprovação comercial.
  const x = filaDir.find((i) => i.id === a.id);
  ok(await chamar(P.diretora, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: x.id, versao: x.versao, resultado: 'APROVADO' }] }));
  const forn = ok(await chamar(P.sup, 'GET', '/api/fornecedores'))[0];
  const cot = ok(await chamar(P.sup, 'POST', `/api/itens/${a.id}/cotacoes`, { fornecedor_id: forn.id, unitario: 5, frete: 0, prazo_dias: 2 }), 201);
  const det = ok(await chamar(P.sup, 'GET', `/api/itens/${a.id}`));
  ok(await chamar(P.sup, 'POST', `/api/itens/${a.id}/enviar-aprovacao`, { cotacao_id: cot.id, justificativa: 'Menor preço', versao: det.versao }));
  const com = ok(await chamar(P.diretora, 'GET', '/api/aprovacoes')).itens.find((i) => i.id === a.id);
  assert.equal(com.estado, 'AGUARDANDO_GESTOR');
  // Depois da cotação: ela devolve para Manutenção; o item continua na aprovação comercial, agora com o outro Gerente.
  ok(await chamar(P.diretora, 'POST', `/api/itens/${a.id}/centro`, { centro_id: manut.id, motivo: 'Era da manutenção mesmo', versao: com.versao }));
  const volta = ok(await chamar(P.gerente, 'GET', '/api/aprovacoes')).itens.find((i) => i.id === a.id);
  assert.equal(volta.estado, 'AGUARDANDO_GESTOR');
  assert.equal(volta.centro_id, manut.id);
});

test('substituto nas férias aprova pelo Gerente; encerrado, deixa de ver', async () => {
  const todos = await pessoas();
  const sup = todos.find((p) => p.email === P.sup);
  const manut = ok(await chamar(P.sol, 'GET', '/api/centros')).find((c) => c.nome === 'Manutenção');
  // Quem não aprova nada não cadastra substituto.
  assert.equal((await chamar(P.sol, 'POST', '/api/substitutos', { substituto_id: sup.id, inicio: '2026-01-01', fim: '2030-01-01' })).status, 400);
  const hoje = new Date().toISOString().slice(0, 10);
  const d = ok(await chamar(P.gerente, 'POST', '/api/substitutos', { substituto_id: sup.id, inicio: hoje, fim: '2030-12-31', motivo: 'Férias' }), 201);
  assert.ok(ok(await chamar(P.sup, 'GET', '/api/notificacoes')).some((n) => /Você aprova por/i.test(n.titulo)));
  const ped = ok(await chamar(P.sol, 'POST', '/api/pedidos', { centro_id: manut.id, itens: [{ ...item, nome: 'Item do substituto' }] }), 201);
  const it = ped.itens[0];
  // O substituto vê e decide; o histórico registra que foi como substituto.
  const fila = ok(await chamar(P.sup, 'GET', '/api/aprovacoes'));
  assert.ok(fila.itens.some((x) => x.id === it.id));
  assert.ok(fila.saldos[manut.id], 'saldos do centro na fila');
  ok(await chamar(P.sup, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: it.id, versao: it.versao, resultado: 'APROVADO' }] }));
  const det = ok(await chamar(P.gerente, 'GET', `/api/itens/${it.id}`));
  assert.equal(det.estado, 'NAO_ENVIADO');
  assert.ok(det.decisoes.some((x) => x.etapa === 'NECESSIDADE_GERENTE' && /substituto de Gerente de Teste/.test(x.motivo)));
  // Encerrado: o substituto não vê mais.
  ok(await chamar(P.gerente, 'POST', `/api/substitutos/${d.id}/encerrar`, {}));
  const ped2 = ok(await chamar(P.sol, 'POST', '/api/pedidos', { centro_id: manut.id, itens: [{ ...item, nome: 'Depois das férias' }] }), 201);
  assert.ok(!ok(await chamar(P.sup, 'GET', '/api/aprovacoes')).itens.some((x) => x.id === ped2.itens[0].id));
  assert.equal((await chamar(P.sup, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: ped2.itens[0].id, versao: ped2.itens[0].versao, resultado: 'APROVADO' }] })).status, 403);
});

test('alçada: cotação até o valor configurado é aprovada só pelo Gerente', async () => {
  ok(await chamar(P.adm, 'PUT', '/api/configuracoes/alcada_diretor_valor', { valor: 1000, motivo: 'Teste de alçada' }));
  const manut = ok(await chamar(P.sol, 'GET', '/api/centros')).find((c) => c.nome === 'Manutenção');
  const forn = ok(await chamar(P.sup, 'GET', '/api/fornecedores'))[0];
  const aprovarAteGerente = async (nome, unitario) => {
    const ped = ok(await chamar(P.sol, 'POST', '/api/pedidos', { centro_id: manut.id, itens: [{ ...item, nome }] }), 201);
    const it = ped.itens[0];
    ok(await chamar(P.gerente, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: it.id, versao: it.versao, resultado: 'APROVADO' }] }));
    const cot = ok(await chamar(P.sup, 'POST', `/api/itens/${it.id}/cotacoes`, { fornecedor_id: forn.id, unitario, frete: 0, prazo_dias: 2 }), 201);
    const det = ok(await chamar(P.sup, 'GET', `/api/itens/${it.id}`));
    ok(await chamar(P.sup, 'POST', `/api/itens/${it.id}/enviar-aprovacao`, { cotacao_id: cot.id, justificativa: 'Menor preço', versao: det.versao }));
    const x = ok(await chamar(P.gerente, 'GET', '/api/aprovacoes')).itens.find((y) => y.id === it.id);
    ok(await chamar(P.gerente, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: x.id, versao: x.versao, resultado: 'APROVADO' }] }));
    return ok(await chamar(P.gerente, 'GET', `/api/itens/${it.id}`));
  };
  const barato = await aprovarAteGerente('Barato', 100); // 2 × 100 = 200
  assert.equal(barato.estado, 'APROVADO');
  assert.ok(barato.decisoes.some((x) => x.etapa === 'COMERCIAL_DIRETOR' && x.resultado === 'DISPENSADA'));
  const caro = await aprovarAteGerente('Caro', 900); // 2 × 900 = 1800
  assert.equal(caro.estado, 'AGUARDANDO_DIRETOR');
  ok(await chamar(P.adm, 'PUT', '/api/configuracoes/alcada_diretor_valor', { valor: 0, motivo: 'Fim do teste' }));
});
