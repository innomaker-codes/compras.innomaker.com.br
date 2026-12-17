// Lista não prevista: nos projetos novos só libera depois da aprovação da prevista; nos que já
// existiam fica sempre liberada. Itens digitados nos pedidos viram materiais não previstos
// (migração 018). Importação da lista por planilha: cada linha na sua lista, sempre material novo.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';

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
  adm: 'rebecacarvalho.innomaker@gmail.com', gerente: 'gerente.teste@innomaker.test',
  fin: 'financeiro.teste@innomaker.test', sup: 'suprimentos.teste@innomaker.test', sol: 'solicitante.teste@innomaker.test',
};

before(async () => {
  await semear();
  db = await obterBanco();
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
const material = (extra) => ({ importacao: 'NAC', categoria: 'Elétrica', quantidade: 2, unidade: 'un', preco: 5, ...extra });

test('projeto novo: a lista não prevista só libera depois da aprovação da prevista', async () => {
  ctx.nab = ok(await chamar(P.gerente, 'GET', '/api/projetos')).find((p) => p.codigo === 'PRJ-102');
  const p = ok(await chamar(P.gerente, 'GET', `/api/projetos/${ctx.nab.id}`));
  assert.equal(p.situacao_lista, 'ABERTA');
  assert.equal(p.nao_prevista_livre, false);
  const r = await chamar(P.gerente, 'POST', `/api/projetos/${ctx.nab.id}/materiais`, material({ lista: 'NAO_PREVISTA', nome: 'Extra' }));
  assert.equal(r.status, 400);
  assert.match(r.corpo.erro, /liberada depois/);
  // Projeto que já existia antes da regra: liberada.
  await db.query('update centros_custo set nao_prevista_livre = true where id = $1', [ctx.nab.id]);
  ok(await chamar(P.gerente, 'POST', `/api/projetos/${ctx.nab.id}/materiais`, material({ lista: 'NAO_PREVISTA', nome: 'Extra' })), 201);
  await db.query('update centros_custo set nao_prevista_livre = false where id = $1', [ctx.nab.id]);
});

test('importação: cada linha na sua lista, ID novo; linha com problema não grava nada', async () => {
  const antes = ok(await chamar(P.gerente, 'GET', `/api/projetos/${ctx.nab.id}/materiais`)).length;
  const itens = [
    material({ linha: 8, lista: 'PREVISTA', nome: 'Cabo PP 3x1,5', unidade: 'm', quantidade: 12.5 }),
    material({ linha: 9, lista: 'NAO_PREVISTA', nome: 'Fusível 10A' }),
  ];
  // Não prevista ainda bloqueada neste projeto novo: nada é gravado.
  const r = await chamar(P.gerente, 'POST', `/api/projetos/${ctx.nab.id}/materiais/importar`, { itens });
  assert.equal(r.status, 400);
  assert.equal(ok(await chamar(P.gerente, 'GET', `/api/projetos/${ctx.nab.id}/materiais`)).length, antes);
  // Erro numa linha aponta a linha da planilha e desfaz tudo.
  await db.query('update centros_custo set nao_prevista_livre = true where id = $1', [ctx.nab.id]);
  const ruim = await chamar(P.gerente, 'POST', `/api/projetos/${ctx.nab.id}/materiais/importar`, {
    itens: [...itens, material({ linha: 10, lista: 'PREVISTA', nome: 'X', categoria: 'Inexistente' })],
  });
  assert.equal(ruim.status, 400);
  assert.match(ruim.corpo.erro, /Linha 10 da planilha/);
  assert.equal(ok(await chamar(P.gerente, 'GET', `/api/projetos/${ctx.nab.id}/materiais`)).length, antes);
  const feito = ok(await chamar(P.gerente, 'POST', `/api/projetos/${ctx.nab.id}/materiais/importar`, { itens }), 201);
  assert.deepEqual(feito, { previstos: 1, nao_previstos: 1 });
  const mats = ok(await chamar(P.gerente, 'GET', `/api/projetos/${ctx.nab.id}/materiais`));
  const cabo = mats.find((m) => m.nome === 'Cabo PP 3x1,5');
  assert.equal(cabo.lista, 'PREVISTA');
  assert.match(cabo.codigo, /^PRJ-102-[A-Z]{3}-NAC-\d{3}$/);
  assert.equal(mats.find((m) => m.nome === 'Fusível 10A').lista, 'NAO_PREVISTA');
});

test('migração 018: itens digitados nos pedidos viram materiais não previstos ligados ao item', async () => {
  const pedido = ok(await chamar(P.gerente, 'POST', '/api/pedidos', {
    centro_id: ctx.nab.id,
    itens: [
      { nome: 'Abraçadeira nylon', descricao: 'Pacote com 100', categoria: 'Elétrica', quantidade: 3, unidade: 'un', data_desejada: '2030-01-10', prioridade: 'MEDIA' },
      { nome: 'Fita isolante', descricao: 'Preta', categoria: 'Elétrica', quantidade: 5, unidade: 'un', data_desejada: '2030-01-10', prioridade: 'URGENTE' },
    ],
  }), 201);
  const sql = fs.readFileSync(new URL('../src/db/migrations/018_nao_prevista_livre.sql', import.meta.url), 'utf8');
  const traz = sql.slice(sql.indexOf('create temp table nao_prev_novos'));
  await db.tx((q) => q.exec(traz));
  const itens = (await db.query('select i.nome, i.material_id, m.lista, m.codigo, m.ativo, m.observacoes, m.prioridade from pedido_itens i left join materiais m on m.id = i.material_id where i.pedido_id = $1 order by i.seq', [pedido.id])).rows;
  assert.equal(itens.length, 2);
  for (const i of itens) {
    assert.ok(i.material_id, `${i.nome} sem material`);
    assert.equal(i.lista, 'NAO_PREVISTA');
    assert.equal(i.ativo, true);
    assert.match(i.codigo, /^PRJ-102-[A-Z]{3}-NAC-\d{3}$/);
    assert.equal(i.observacoes, 'Trazido da solicitação de compra.');
  }
  // URGENTE (só existe no pedido) vira ALTA na lista.
  assert.equal(itens.find((i) => i.nome === 'Fita isolante').prioridade, 'ALTA');
  // IDs únicos e o contador continua depois deles.
  const novo = ok(await chamar(P.gerente, 'POST', `/api/projetos/${ctx.nab.id}/materiais`, material({ lista: 'NAO_PREVISTA', nome: 'Depois' })), 201);
  assert.ok(!itens.some((i) => i.codigo === novo.codigo));
  // Rodar de novo não duplica (os itens já têm material).
  await db.tx((q) => q.exec(traz));
  const n = (await db.query(`select count(*)::int as n from materiais where nome in ('Abraçadeira nylon', 'Fita isolante')`)).rows[0].n;
  assert.equal(n, 2);
});

test('resumo do projeto: o realizado fecha com compras da lista, fora da lista, reembolsos e estoque', async () => {
  for (const proj of ok(await chamar(P.adm, 'GET', '/api/projetos'))) {
    const r = ok(await chamar(P.adm, 'GET', `/api/projetos/${proj.id}/resumo`));
    const origem = (o) => Number(r.por_origem.find((x) => x.origem === o)?.valor || 0);
    const realizado = r.por_origem.reduce((s, o) => s + Number(o.valor), 0);
    const partes = Number(r.compras.da_lista) + Number(r.compras.fora_da_lista) + origem('REEMBOLSO') + origem('ESTOQUE');
    assert.ok(Math.abs(realizado - partes) < 0.01, `${proj.nome}: realizado ${realizado} x partes ${partes}`);
  }
});

test('dashboard em Serviços: Gerente e Diretor dos seus projetos, Financeiro e ADM; os demais não', async () => {
  const doFin = ok(await chamar(P.fin, 'GET', '/api/dashboard/projetos'));
  const doAdm = ok(await chamar(P.adm, 'GET', '/api/dashboard/projetos'));
  assert.ok(doAdm.length > 0);
  assert.equal(doFin.length, doAdm.length);
  assert.ok(doFin.every((p) => p.realizado != null));
  const det = ok(await chamar(P.fin, 'GET', `/api/dashboard/projetos/${doFin[0].id}`));
  assert.ok(Array.isArray(det.materiais) && det.resumo.por_origem);
  assert.equal(det.projeto.abre_projeto, false); // o Financeiro vê o dashboard, não a lista do projeto
  const doGerente = ok(await chamar(P.gerente, 'GET', '/api/dashboard/projetos'));
  assert.ok(doGerente.some((p) => p.id === ctx.nab.id));
  assert.ok(doGerente.every((p) => 'voucher' in p));
  // Voucher: o cartão traz o saldo; o detalhe traz a série mês a mês, que fecha com o total.
  const comVoucher = doFin.find((p) => p.voucher);
  assert.ok(comVoucher, 'o NITEE do seed tem voucher');
  assert.ok(doFin.some((p) => p.voucher === null));
  const dv = ok(await chamar(P.fin, 'GET', `/api/dashboard/projetos/${comVoucher.id}`)).voucher;
  assert.ok(dv.meses.length >= 4);
  assert.equal(dv.saldo, comVoucher.voucher.saldo);
  const somaGasto = dv.gasto_sem_data + dv.meses.reduce((s, m) => s + m.gasto, 0);
  assert.ok(Math.abs(somaGasto - dv.gasto) < 0.01, `gasto ${dv.gasto} x meses ${somaGasto}`);
  const somaDisp = dv.saldo_inicial + dv.meses.reduce((s, m) => s + m.credito, 0);
  assert.ok(Math.abs(somaDisp - dv.disponivel) < 0.01);
  assert.ok(['NEGATIVO', 'COBRE', 'ACABA', 'SEM_HISTORICO'].includes(dv.previsao.tipo));
  const semVoucher = doFin.find((p) => p.voucher === null);
  assert.equal(ok(await chamar(P.fin, 'GET', `/api/dashboard/projetos/${semVoucher.id}`)).voucher, null);
  for (const quem of [P.sup, P.sol]) {
    assert.deepEqual(ok(await chamar(quem, 'GET', '/api/dashboard/projetos')), []);
    assert.equal((await chamar(quem, 'GET', `/api/dashboard/projetos/${doAdm[0].id}`)).status, 403);
  }
});

test('inventário: Suprimentos edita e baixa estoque; funcionário comum não altera', async () => {
  const item = ok(await chamar(P.sup, 'GET', '/api/estoque'))[0];
  const editado = ok(await chamar(P.sup, 'PUT', `/api/estoque/${item.id}`, {
    local_id: item.local_id, versao: item.versao, nome: `${item.nome} (revisado)`, motivo: 'Nome corrigido por Suprimentos',
  }));
  assert.equal(editado.nome, `${item.nome} (revisado)`);
  const baixa = await chamar(P.sup, 'POST', `/api/estoque/${item.id}/baixas`, { quantidade: 1, centro_id: ctx.nab.id, data: '2026-11-23', etiquetado: true, versao: editado.versao });
  assert.equal(baixa.status, 201, JSON.stringify(baixa.corpo));
  assert.equal((await chamar(P.sol, 'PUT', `/api/estoque/${item.id}`, { local_id: item.local_id, versao: editado.versao, motivo: 'x' })).status, 403);
});

test('proposta de cotação: sem link (compra presencial) e com frete e desconto em branco', async () => {
  const area = ok(await chamar(P.adm, 'GET', '/api/centros')).find((c) => c.tipo === 'AREA');
  const ped = ok(await chamar(P.adm, 'POST', '/api/pedidos', { centro_id: area.id, itens: [{ nome: 'Parafuso M5', descricao: 'Inox', categoria: 'Elétrica', quantidade: 2, unidade: 'un', data_desejada: '2030-01-01', prioridade: 'MEDIA', preco_estimado: 3, frete: 0 }] }), 201);
  const it = (await db.query(`update pedido_itens set estado = 'NAO_ENVIADO' where pedido_id = $1 returning id`, [ped.id])).rows[0];
  let f = (await db.query('select id from fornecedores where ativo limit 1')).rows[0];
  if (!f) f = (await db.query(`insert into fornecedores (nome) values ('Loja do bairro') returning id`)).rows[0];
  const c = ok(await chamar(P.sup, 'POST', `/api/itens/${it.id}/cotacoes`, {
    fornecedor_id: String(f.id), canal_id: '', unitario: '12,50', frete: '', desconto: '', prazo_dias: '1', pagamento: 'Dinheiro na loja', validade: '', link: '', observacoes: '', anexos: [],
  }), 201);
  assert.equal(Number(c.frete), 0);
  assert.equal(Number(c.desconto), 0);
  assert.equal(c.link, '');
});

test('cancelamento: o solicitante cancela o pedido, sai da aprovação e o Gerente é avisado; o ADM cancela com motivo e o solicitante vê', async () => {
  const item = (nome) => ({ nome, descricao: 'Teste', categoria: 'Elétrica', quantidade: 1, unidade: 'un', data_desejada: '2030-02-01', prioridade: 'MEDIA' });
  const ped = ok(await chamar(P.sol, 'POST', '/api/pedidos', { centro_id: ctx.nab.id, itens: [item('Chave de fenda'), item('Alicate')] }), 201);
  const naFila = async () => ok(await chamar(P.gerente, 'GET', '/api/aprovacoes')).itens.filter((i) => i.pedido_id === ped.id).length;
  assert.equal(await naFila(), 2);
  assert.ok(ok(await chamar(P.gerente, 'GET', '/api/notificacoes')).some((n) => n.titulo.includes('aguardam sua aprovação') && n.titulo.includes(ped.codigo)));
  // O solicitante vê os efeitos e cancela o pedido inteiro.
  ok(await chamar(P.sol, 'GET', `/api/pedidos/${ped.id}/efeitos-cancelamento`));
  ok(await chamar(P.sol, 'POST', `/api/pedidos/${ped.id}/cancelar`, { motivo: 'Não precisa mais' }));
  assert.equal(await naFila(), 0);
  assert.ok(ok(await chamar(P.gerente, 'GET', '/api/notificacoes')).some((n) => n.titulo.includes('não precisa mais agir') && n.texto.includes('Não precisa mais')));
  // Outra pessoa (não Suprimentos) não cancela o pedido dos outros.
  const ped2 = ok(await chamar(P.sol, 'POST', '/api/pedidos', { centro_id: ctx.nab.id, itens: [item('Multímetro')] }), 201);
  assert.equal((await chamar(P.fin, 'POST', `/api/pedidos/${ped2.id}/cancelar`, { motivo: 'x' })).status, 403);
  // O ADM cancela o item em qualquer etapa, com motivo; o solicitante é avisado e vê o motivo no pedido.
  const it2 = ok(await chamar(P.sol, 'GET', `/api/pedidos/${ped2.id}`)).itens[0];
  ok(await chamar(P.adm, 'POST', `/api/itens/${it2.id}/cancelar`, { motivo: 'Compra centralizada no estoque', versao: it2.versao }));
  assert.ok(ok(await chamar(P.sol, 'GET', '/api/notificacoes')).some((n) => n.titulo.includes('cancelado por') && n.texto.includes('Compra centralizada no estoque')));
  const visto = ok(await chamar(P.sol, 'GET', `/api/pedidos/${ped2.id}`)).itens[0];
  assert.equal(visto.estado, 'CANCELADO');
  assert.equal(visto.encerramento.motivo, 'Compra centralizada no estoque');
});

test('migração 019: itens abertos de pedido cancelado saem das filas', async () => {
  const ped = ok(await chamar(P.sol, 'POST', '/api/pedidos', { centro_id: ctx.nab.id, itens: [{ nome: 'Trena', descricao: '5 m', categoria: 'Elétrica', quantidade: 1, unidade: 'un', data_desejada: '2030-02-01', prioridade: 'MEDIA' }] }), 201);
  await db.query('update pedidos set cancelado = true where id = $1', [ped.id]); // como veio da planilha antiga
  const sql = fs.readFileSync(new URL('../src/db/migrations/019_itens_de_pedidos_cancelados.sql', import.meta.url), 'utf8');
  await db.tx((q) => q.exec(sql));
  const it = (await db.query('select estado from pedido_itens where pedido_id = $1', [ped.id])).rows[0];
  assert.equal(it.estado, 'CANCELADO');
  assert.equal(ok(await chamar(P.gerente, 'GET', '/api/aprovacoes')).itens.filter((i) => i.pedido_id === ped.id).length, 0);
});

test('projeto com voucher: sem lista de materiais (compra direto por solicitação) e o Gerente é avisado', async () => {
  const lin = ok(await chamar(P.gerente, 'GET', '/api/projetos')).find((p) => p.codigo === 'PRJ-109');
  assert.equal(lin.tem_voucher, false);
  assert.equal((await chamar(P.gerente, 'POST', `/api/projetos/${lin.id}/materiais`, material({ lista: 'NAO_PREVISTA', nome: 'Antes do voucher' }))).status, 400);
  // O Financeiro pede o voucher; só vale depois que o ADM aprova.
  const pedido = ok(await chamar(P.fin, 'PUT', `/api/vouchers/${lin.id}`, { saldo_inicial: 2000, inicio: '2026-01-01', credito_mensal: 500, motivo: 'Contrato com voucher' }), 202);
  assert.equal(pedido.pendente, true);
  assert.equal(ok(await chamar(P.gerente, 'GET', `/api/projetos/${lin.id}`)).tem_voucher, false);
  assert.equal((await chamar(P.fin, 'PUT', `/api/vouchers/${lin.id}`, { saldo_inicial: 1, inicio: '2026-01-01', credito_mensal: 1, motivo: 'Outro pedido' })).status, 409);
  assert.equal((await chamar(P.fin, 'POST', `/api/vouchers/alteracoes/${pedido.alteracao.id}/decisao`, { resultado: 'APROVADO', versao: 1 })).status, 403);
  const fila = ok(await chamar(P.adm, 'GET', '/api/vouchers/alteracoes'));
  assert.match(fila.find((a) => a.id === pedido.alteracao.id).descricao, /saldo inicial R\$\s?2\.000,00/);
  ok(await chamar(P.adm, 'POST', `/api/vouchers/alteracoes/${pedido.alteracao.id}/decisao`, { resultado: 'APROVADO', versao: 1 }));
  assert.ok(ok(await chamar(P.fin, 'GET', '/api/notificacoes')).some((n) => /aprovado pelo ADM/i.test(n.titulo)));
  const p = ok(await chamar(P.gerente, 'GET', `/api/projetos/${lin.id}`));
  assert.equal(p.tem_voucher, true);
  // Nenhuma lista: nem prevista, nem não prevista, nem importação, nem fechamento.
  for (const lista of ['PREVISTA', 'NAO_PREVISTA']) {
    const r = await chamar(P.gerente, 'POST', `/api/projetos/${lin.id}/materiais`, material({ lista, nome: 'Material' }));
    assert.equal(r.status, 400);
    assert.match(r.corpo.erro, /voucher e não tem lista de materiais/);
  }
  assert.equal((await chamar(P.gerente, 'POST', `/api/projetos/${lin.id}/materiais/importar`, { itens: [material({ linha: 8, lista: 'NAO_PREVISTA', nome: 'Da planilha' })] })).status, 400);
  assert.equal((await chamar(P.gerente, 'POST', `/api/projetos/${lin.id}/fechamentos`, {})).status, 400);
  // A compra é feita direto por solicitação, com item digitado.
  ok(await chamar(P.gerente, 'POST', '/api/pedidos', { centro_id: lin.id, itens: [{ nome: 'Compra do voucher', descricao: 'Sem lista', categoria: 'Elétrica', quantidade: 1, unidade: 'un', data_desejada: '2030-01-10', prioridade: 'MEDIA' }] }), 201);
  const aviso = (await db.query(`select n.* from notificacoes n join usuarios u on u.id = n.usuario_id where u.email = $1 and n.titulo like '%agora tem voucher%'`, [P.gerente])).rows;
  assert.equal(aviso.length, 1);
  assert.match(aviso[0].texto, /não tem lista de materiais/);
  // Lista de projetos e dashboard sabem que é projeto com voucher.
  assert.equal(ok(await chamar(P.gerente, 'GET', '/api/projetos')).find((x) => x.id === lin.id).tem_voucher, true);
  assert.equal(ok(await chamar(P.fin, 'GET', `/api/dashboard/projetos/${lin.id}`)).projeto.tem_voucher, true);
});

test('teto de gastos: ADM ou Diretor define; passar do teto não bloqueia e avisa Gerente, Diretor e ADM uma vez', async () => {
  const lava = ok(await chamar(P.adm, 'GET', '/api/projetos')).find((p) => p.codigo === 'PRJ-101');
  // Gerente, Financeiro e Suprimentos não definem o teto.
  for (const quem of [P.gerente, P.fin, P.sup]) {
    const c = (await db.query('select diretor_id from centros_custo where id = $1', [lava.id])).rows[0];
    const u = (await db.query('select id from usuarios where email = $1', [quem])).rows[0];
    if (u?.id === c.diretor_id) continue;
    assert.equal((await chamar(quem, 'PUT', `/api/projetos/${lava.id}/teto`, { valor: 100, motivo: 'teste' })).status, 403, quem);
  }
  const alertas = async () => (await db.query(`select usuario_id from notificacoes where titulo like $1`, ['LAVA: gastos passaram do teto%'])).rows;
  // Teto acima do realizado: sem alerta.
  ok(await chamar(P.adm, 'PUT', `/api/projetos/${lava.id}/teto`, { valor: Number(lava.realizado) + 1000, motivo: 'Teto do contrato' }));
  assert.equal((await alertas()).length, 0);
  const p = ok(await chamar(P.adm, 'GET', `/api/projetos/${lava.id}`));
  assert.equal(Number(p.teto), Number(lava.realizado) + 1000);
  assert.equal(p.pode_teto, true);
  // Um gasto que passa do teto (baixa de estoque de R$ 2.000 para o projeto): alerta na hora, para
  // Gerente, Diretor e ADM; a baixa não é bloqueada.
  ok(await chamar(P.adm, 'PUT', `/api/projetos/${lava.id}/teto`, { valor: Number(lava.realizado) + 1000, motivo: 'Teto menor' }));
  const item = (await db.query(`select e.* from estoque_itens e where e.prefixo <> 'CON' and e.centro_origem_id is distinct from $1 and not e.manutencao order by e.id limit 1`, [lava.id])).rows[0];
  await db.query('update estoque_itens set unitario = 2000 where id = $1', [item.id]);
  await db.query(`insert into estoque_movimentos (item_id, tipo, quantidade, data, usuario_id) values ($1, 'ENTRADA', 1, current_date, (select id from usuarios where email = $2))`, [item.id, P.adm]);
  const v = (await db.query('select versao from estoque_itens where id = $1', [item.id])).rows[0].versao;
  ok(await chamar('estoque.teste@innomaker.test', 'POST', `/api/estoque/${item.id}/baixas`, { quantidade: 1, centro_id: lava.id, versao: v }), 201);
  const quem = new Set((await alertas()).map((a) => a.usuario_id));
  const c = (await db.query('select gerente_id, diretor_id from centros_custo where id = $1', [lava.id])).rows[0];
  const adm = (await db.query('select id from usuarios where email = $1', [P.adm])).rows[0].id;
  for (const i of [c.gerente_id, c.diretor_id, adm].filter(Boolean)) assert.ok(quem.has(i), `usuário ${i} sem alerta`);
  const n = (await alertas()).length;
  // Outra gravação qualquer não repete o alerta (já avisado), e nada é bloqueado.
  ok(await chamar(P.adm, 'POST', `/api/projetos/${lava.id}/materiais`, material({ lista: 'NAO_PREVISTA', nome: 'Depois do teto' })), 201);
  assert.equal((await alertas()).length, n);
  // Tirar o teto.
  assert.equal(ok(await chamar(P.adm, 'PUT', `/api/projetos/${lava.id}/teto`, { valor: '', motivo: 'Sem teto' })).teto, null);
  assert.equal(ok(await chamar(P.adm, 'GET', `/api/projetos/${lava.id}`)).teto, null);
});

test('projeto desativado some de Serviços para o grupo do projeto; ADM, Gerente e Diretor continuam vendo', async () => {
  const lava = ok(await chamar(P.adm, 'GET', '/api/projetos')).find((p) => p.codigo === 'PRJ-101');
  // O solicitante está no grupo Projeto_LAVA: vê o projeto enquanto ativo.
  assert.ok(ok(await chamar(P.sol, 'GET', '/api/projetos')).some((p) => p.id === lava.id));
  ok(await chamar(P.sol, 'GET', `/api/projetos/${lava.id}`));
  await db.query('update centros_custo set ativo = false where id = $1', [lava.id]);
  try {
    assert.ok(!ok(await chamar(P.sol, 'GET', '/api/projetos')).some((p) => p.id === lava.id));
    const r = await chamar(P.sol, 'GET', `/api/projetos/${lava.id}`);
    assert.equal(r.status, 403);
    assert.match(r.corpo.erro, /desativado/);
    assert.equal((await chamar(P.sol, 'GET', `/api/projetos/${lava.id}/materiais`)).status, 403);
    // Quem cuida do projeto continua vendo (para consultar o histórico).
    const c = (await db.query('select gerente_id, diretor_id from centros_custo where id = $1', [lava.id])).rows[0];
    const gerente = (await db.query('select email from usuarios where id = $1', [c.gerente_id])).rows[0]?.email;
    for (const quem of [P.adm, gerente].filter(Boolean)) {
      assert.ok(ok(await chamar(quem, 'GET', '/api/projetos')).some((p) => p.id === lava.id), quem);
      ok(await chamar(quem, 'GET', `/api/projetos/${lava.id}`));
    }
  } finally {
    await db.query('update centros_custo set ativo = true where id = $1', [lava.id]);
  }
});

test('migração 026: item parado com o Diretor na necessidade vai para a cotação, com registro', async () => {
  const nab = ok(await chamar(P.adm, 'GET', '/api/projetos')).find((p) => p.codigo === 'PRJ-102');
  await db.query('update centros_custo set nao_prevista_livre = true where id = $1', [nab.id]);
  const ped = ok(await chamar(P.sol, 'POST', '/api/pedidos', {
    centro_id: nab.id, itens: [{ nome: 'Item com o Diretor', descricao: 'teste', categoria: 'Elétrica', quantidade: 1, unidade: 'un', data_desejada: '2030-01-10', prioridade: 'MEDIA' }],
  }), 201);
  const itemId = ped.itens[0].id;
  // Estado antigo (de antes da regra nova).
  await db.query(`update pedido_itens set estado = 'AGUARDANDO_DIRETOR_NECESSIDADE' where id = $1`, [itemId]);
  const sql = fs.readFileSync(new URL('../src/db/migrations/026_necessidade_so_gerente.sql', import.meta.url), 'utf8');
  await db.tx((q) => q.exec(sql));
  const it = ok(await chamar(P.adm, 'GET', `/api/itens/${itemId}`));
  assert.equal(it.estado, 'NAO_ENVIADO');
  assert.ok(it.decisoes.some((d) => d.etapa === 'NECESSIDADE_DIRETOR' && d.resultado === 'DISPENSADA'));
  await db.query('update centros_custo set nao_prevista_livre = false where id = $1', [nab.id]);
});

test('Financeiro › Centros de custo: dashboards de projetos e áreas; pedido de crédito mensal recusado pelo ADM', async () => {
  const centros = ok(await chamar(P.fin, 'GET', '/api/dashboard/centros'));
  assert.ok(centros.some((c) => c.tipo === 'PROJETO') && centros.some((c) => c.tipo === 'AREA'));
  const area = centros.find((c) => c.tipo === 'AREA');
  const dash = ok(await chamar(P.fin, 'GET', `/api/dashboard/projetos/${area.id}`));
  assert.equal(dash.projeto.tipo, 'AREA');
  assert.deepEqual(dash.materiais, []);
  assert.ok(Array.isArray(dash.resumo.por_mes));
  // Quem não é Financeiro, ADM, Gerente ou Diretor não vê.
  assert.equal((await chamar(P.sup, 'GET', `/api/dashboard/projetos/${area.id}`)).status, 403);
  // Pedido de novo crédito mensal: o ADM recusa (com motivo) e nada muda.
  const v = ok(await chamar(P.fin, 'GET', '/api/vouchers')).find((x) => x.inicio);
  const antes = v.credito_atual;
  const ped = ok(await chamar(P.fin, 'POST', `/api/vouchers/${v.centro_id}/vigencias`, { inicio: `${new Date().toISOString().slice(0, 7)}-01`, credito_mensal: 9999, motivo: 'Aumento do contrato' }), 202);
  assert.equal((await chamar(P.adm, 'POST', `/api/vouchers/alteracoes/${ped.alteracao.id}/decisao`, { resultado: 'RECUSADO', versao: 1 })).status, 400);
  ok(await chamar(P.adm, 'POST', `/api/vouchers/alteracoes/${ped.alteracao.id}/decisao`, { resultado: 'RECUSADO', motivo: 'Contrato ainda não assinado', versao: 1 }));
  assert.equal(ok(await chamar(P.fin, 'GET', '/api/vouchers')).find((x) => x.centro_id === v.centro_id).credito_atual, antes);
});

test('inventário: estoque mínimo avisa na baixa; transferência de local fica no histórico', async () => {
  const EST = 'estoque.teste@innomaker.test';
  const lista = ok(await chamar(EST, 'GET', '/api/estoque'));
  const e = lista.find((x) => !x.manutencao && x.prefixo !== 'CON' && Number(x.saldo) >= 3);
  assert.ok(e, 'item com saldo para o teste');
  const minimo = Number(e.saldo) - 1;
  const ed = ok(await chamar(EST, 'PUT', `/api/estoque/${e.id}`, { local_id: e.local_id, versao: e.versao, estoque_minimo: String(minimo), motivo: 'Definir mínimo' }));
  assert.equal(Number(ed.estoque_minimo), minimo);
  const nab = ok(await chamar(P.adm, 'GET', '/api/projetos')).find((p) => p.codigo === 'PRJ-102');
  const v = ok(await chamar(EST, 'GET', `/api/estoque/${e.id}`)).versao;
  ok(await chamar(EST, 'POST', `/api/estoque/${e.id}/baixas`, { quantidade: 1, centro_id: nab.id, versao: v, etiquetado: true }), 201);
  assert.ok(ok(await chamar(P.sup, 'GET', '/api/notificacoes')).some((n) => /chegou no estoque mínimo/i.test(n.titulo)));
  // Transferência.
  const locais = ok(await chamar(EST, 'GET', '/api/locais'));
  const item = ok(await chamar(EST, 'GET', `/api/estoque/${e.id}`));
  const outro = locais.find((l) => l.id !== item.local_id && l.ativo);
  ok(await chamar(EST, 'POST', `/api/estoque/${e.id}/transferir`, { local_id: outro.id, motivo: 'Mudou de prateleira', versao: item.versao }), 201);
  const depois = ok(await chamar(EST, 'GET', `/api/estoque/${e.id}`));
  assert.equal(depois.local_id, outro.id);
  assert.equal(depois.transferencias[0].para_local, outro.nome);
  assert.equal((await chamar(EST, 'POST', `/api/estoque/${e.id}/transferir`, { local_id: outro.id, motivo: 'De novo', versao: depois.versao })).status, 400);
});

test('voucher: editar o acumulado recalcula o saldo inicial', async () => {
  const v = ok(await chamar(P.adm, 'GET', '/api/vouchers')).find((x) => x.inicio);
  ok(await chamar(P.adm, 'PUT', `/api/vouchers/${v.centro_id}`, { inicio: String(v.inicio).slice(0, 10), acumulado: '12345,67', versao: v.versao, motivo: 'Corrigir o acumulado' }));
  const d = ok(await chamar(P.adm, 'GET', '/api/vouchers')).find((x) => x.centro_id === v.centro_id);
  assert.ok(Math.abs(Number(d.saldo_inicial) + Number(d.creditos) - 12345.67) < 0.01, `acumulado ${Number(d.saldo_inicial) + Number(d.creditos)}`);
});

test('apagar categoria em uso exige outra no lugar e troca os registros', async () => {
  const cat = ok(await chamar(P.adm, 'POST', '/api/listas', { tipo: 'CATEGORIA', valor: 'Temporária de teste', sigla: 'TMQ' }), 201);
  const nab = ok(await chamar(P.adm, 'GET', '/api/projetos')).find((p) => p.codigo === 'PRJ-102');
  await db.query('update centros_custo set nao_prevista_livre = true where id = $1', [nab.id]);
  const m = ok(await chamar(P.adm, 'POST', `/api/projetos/${nab.id}/materiais`, material({ lista: 'NAO_PREVISTA', nome: 'Com categoria temporária', categoria: 'Temporária de teste' })), 201);
  const uso = ok(await chamar(P.adm, 'GET', `/api/listas/${cat.id}/uso`));
  assert.equal(uso.usos[0].n, 1);
  const sem = await chamar(P.adm, 'POST', `/api/listas/${cat.id}/apagar`, { motivo: 'Categoria repetida' });
  assert.equal(sem.status, 409);
  assert.match(sem.corpo.erro, /em uso/);
  const eletrica = ok(await chamar(P.adm, 'GET', '/api/listas?tipo=CATEGORIA')).find((l) => l.valor === 'Elétrica');
  ok(await chamar(P.adm, 'POST', `/api/listas/${cat.id}/apagar`, { substituto_id: eletrica.id, motivo: 'Categoria repetida' }));
  const depois = ok(await chamar(P.adm, 'GET', `/api/projetos/${nab.id}/materiais`)).find((x) => x.id === m.id);
  assert.equal(depois.categoria, 'Elétrica');
  assert.ok(!ok(await chamar(P.adm, 'GET', '/api/listas')).some((l) => l.id === cat.id));
  await db.query('update centros_custo set nao_prevista_livre = false where id = $1', [nab.id]);
});
