// Financeiro ERP, fase 2A (docs/financeiro-erp.md, item 7): razão em partidas dobradas com os dados
// fictícios de dezembro/2026 do protótipo. Casos T1–T6, T9, T12, T13, T15 e T16.
// Simulação isolada: só ADM e grupo TesteFinanceiro; cadastros próprios; "Zerar simulação" limpa tudo.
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
const { lancar } = await import('../src/lib/financeiro.js');

const P = {
  adm: 'rebecacarvalho.innomaker@gmail.com',
  sol: 'solicitante.teste@innomaker.test',
  sup: 'suprimentos.teste@innomaker.test',
  fin: 'financeiro.teste@innomaker.test',
  tst: 'testador.financeiro@innomaker.test',
};
let base;
let servidor;

before(async () => {
  await semear();
  const db = await obterBanco();
  await db.query(`insert into usuarios (email, nome, grupos) values ($1, 'Testador Financeiro', array['funcionarios', 'TesteFinanceiro'])`, [P.tst]);
  ({ server: servidor } = await criarServidor());
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
});
after(() => new Promise((r) => servidor.close(r)));

async function chamar(email, metodo, url, dados) {
  const headers = { Cookie: `dev_email=${email}`, Accept: 'application/json' };
  if (metodo !== 'GET') { headers['Content-Type'] = 'application/json'; headers['X-Request-Id'] = crypto.randomUUID(); }
  const r = await fetch(base + url, { method: metodo, headers, body: dados ? JSON.stringify(dados) : undefined });
  const txt = await r.text();
  let corpo;
  try { corpo = JSON.parse(txt); } catch { corpo = txt; }
  return { status: r.status, corpo };
}
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.corpo)); return r.corpo; };

const ctx = {};
const resumo = async () => ok(await chamar(P.tst, 'GET', '/api/fin/resumo'));
const conta = async (codigo) => ok(await chamar(P.tst, 'GET', '/api/fin/contas')).find((k) => k.codigo === codigo).id;
const titulo = async (dados) => ok(await chamar(P.tst, 'POST', '/api/fin/titulos', dados), 201)[0];
const baixa = async (dados) => ok(await chamar(P.tst, 'POST', '/api/fin/baixas', dados), 201);
const balancete = async () => ok(await chamar(P.tst, 'GET', '/api/fin/balancete?ate=2027-12-31'));
const saldoConta = async (codigo) => Number((await balancete()).contas.find((k) => k.codigo === codigo)?.saldo || 0);

test('só o ADM e o grupo TesteFinanceiro usam a simulação; o Financeiro de verdade não entra, e o testador não entra no Financeiro de verdade', async () => {
  assert.equal((await chamar(P.sol, 'GET', '/api/fin/contas')).status, 403);
  assert.equal((await chamar(P.sup, 'GET', '/api/fin/resumo')).status, 403);
  assert.equal((await chamar(P.fin, 'GET', '/api/fin/resumo')).status, 403);
  ok(await chamar(P.adm, 'GET', '/api/fin/resumo'));
  ok(await chamar(P.tst, 'GET', '/api/fin/resumo'));
  assert.equal((await chamar(P.tst, 'GET', '/api/centros/alteracoes')).status, 403);
  // Começa vazia: nenhuma pessoa, área ou projeto vem do sistema.
  assert.deepEqual(ok(await chamar(P.tst, 'GET', '/api/fin/pessoas')), []);
  assert.deepEqual(ok(await chamar(P.tst, 'GET', '/api/fin/centros')), []);
});

test('T1: saldo inicial entra uma vez, por conta, e nunca como receita', async () => {
  const b = ok(await chamar(P.tst, 'POST', '/api/fin/contas-bancarias', { nome: 'Banco Teste', tipo: 'CORRENTE', abertura_data: '2026-12-01', saldo_inicial: '10.000,00' }), 201);
  ctx.banco = b.id;
  assert.equal(Number((await resumo()).caixa), 10000);
  const bal = await balancete();
  assert.ok(bal.fecha);
  assert.equal(Number(bal.contas.find((k) => k.codigo === '2.9.01').saldo), 10000);
  assert.ok(!bal.contas.some((k) => k.codigo.startsWith('3')));
});

test('T2–T5: títulos de dezembro, baixas com movimento junto e saldos calculados', async () => {
  // Clientes e fornecedores da simulação: só o ADM cadastra (menu ADM); quem testa escolhe da lista.
  assert.equal((await chamar(P.tst, 'POST', '/api/fin/pessoas', { tipo: 'FORNECEDOR', nome: 'Fornecedor Simulado' })).status, 403);
  const forn = ok(await chamar(P.adm, 'POST', '/api/fin/pessoas', { tipo: 'FORNECEDOR', nome: 'Fornecedor Simulado' }), 201).id;
  // Fornecedor real do sistema não serve na simulação.
  const real = ok(await chamar(P.adm, 'GET', '/api/fornecedores'))[0].id;
  assert.equal((await chamar(P.tst, 'POST', '/api/fin/titulos', { tipo: 'PAGAR', fornecedor_id: real + 1000, descricao: 'x', valor: 1, conta_id: await conta('4.20.03'), vencimento: '2026-12-10' })).status, 400);
  ctx.forn = forn;
  const pagar = [['Aluguel', 2000, '4.20.03'], ['Internet', 250, '4.20.01'], ['Licenças', 800, '4.23.02'], ['Serviços terceirizados', 3000, '4.22.06'],
    ['Salários', 5000, '4.21.01'], ['Marketing', 1000, '4.24.03'], ['Energia', 450, '4.20.08']];
  ctx.pag = {};
  for (const [descricao, valor, codigo] of pagar) {
    ctx.pag[descricao] = await titulo({ tipo: 'PAGAR', fornecedor_id: forn, descricao, valor, conta_id: await conta(codigo), emissao: '2026-12-01', competencia: '2026-12-01', vencimento: '2026-12-10' });
  }
  ctx.rec = {};
  // Receita operacional exige projeto.
  const prj = ok(await chamar(P.tst, 'POST', '/api/fin/centros', { tipo: 'PROJETO', nome: 'Projeto Simulado' }), 201);
  for (const [nome, valor] of [['Cliente Alfa', 8000], ['Cliente Beta', 5000], ['Cliente Gama', 4000], ['Cliente Delta', 8000]]) {
    const c = ok(await chamar(P.adm, 'POST', '/api/fin/pessoas', { tipo: 'CLIENTE', nome }), 201);
    ctx.rec[nome] = await titulo({ tipo: 'RECEBER', cliente_id: c.id, descricao: `Serviços ${nome}`, valor, conta_id: await conta('3.10.03'), projeto_id: prj.id, emissao: '2026-12-01', competencia: '2026-12-01', vencimento: '2026-12-15' });
  }
  let r = await resumo();
  assert.equal(Number(r.a_pagar), 12500);
  assert.equal(Number(r.a_receber), 25000);

  const pag = (t, valor, data = '2026-12-05') => baixa({ sentido: 'PAGAMENTO', data, conta_bancaria_id: ctx.banco, itens: [{ titulo_id: t.id, principal: valor }] });
  const rec = (t, valor) => baixa({ sentido: 'RECEBIMENTO', data: '2026-12-05', conta_bancaria_id: ctx.banco, itens: [{ titulo_id: t.id, principal: valor }] });
  ctx.bxInternet = await pag(ctx.pag.Internet, 250);
  await pag(ctx.pag['Serviços terceirizados'], 1000);
  await pag(ctx.pag.Energia, 450, '2026-12-06');
  await rec(ctx.rec['Cliente Alfa'], 8000);
  await rec(ctx.rec['Cliente Beta'], 3000);
  await rec(ctx.rec['Cliente Gama'], 4000);

  r = await resumo();
  assert.equal(Number(r.a_pagar), 10800); // Energia paga: título e caixa juntos (T4)
  assert.equal(Number(r.a_receber), 10000); // Delta sem baixa (T3)
  assert.equal(Number(r.caixa), 23300); // 10.000 + 15.000 − 1.700 (T5)
  const terc = ok(await chamar(P.tst, 'GET', `/api/fin/titulos/${ctx.pag['Serviços terceirizados'].id}`));
  assert.ok(['PARCIAL', 'VENCIDO'].includes(terc.status));
  assert.equal(Number(terc.saldo), 2000);
  assert.equal(ok(await chamar(P.tst, 'GET', `/api/fin/titulos/${ctx.pag.Energia.id}`)).status, 'LIQUIDADO');
  // Toda baixa tem o movimento: 1 abertura + 6 baixas.
  const movs = ok(await chamar(P.tst, 'GET', `/api/fin/movimentos?conta_bancaria_id=${ctx.banco}`));
  assert.equal(movs.length, 7);
  assert.equal(Number(movs.at(-1).saldo), 23300);

  // Delta pagou e só faltava a baixa: lançar a baixa leva caixa e título juntos (T3).
  const bxDelta = await rec(ctx.rec['Cliente Delta'], 5000);
  r = await resumo();
  assert.equal(Number(r.a_receber), 5000);
  assert.equal(Number(r.caixa), 28300);
  ok(await chamar(P.tst, 'POST', `/api/fin/baixas/${bxDelta.id}/estornar`, { motivo: 'Teste: o Delta não pagou' }));
  r = await resumo();
  assert.equal(Number(r.a_receber), 10000);
  assert.equal(Number(r.caixa), 23300);
  // Título liquidado não recebe outra baixa.
  assert.equal((await chamar(P.tst, 'POST', '/api/fin/baixas', { sentido: 'PAGAMENTO', data: '2026-12-07', conta_bancaria_id: ctx.banco, itens: [{ titulo_id: ctx.pag.Energia.id, principal: 1 }] })).status, 400);
});

test('T6 e tarifa: resultado por competência, saldo inicial fora do resultado e tarifa avulsa', async () => {
  assert.equal(await saldoConta('3.10'), 25000); // receita pelo faturado, não pelo recebido
  assert.equal(await saldoConta('4'), 12500); // despesas pelo lançado, não pelo pago
  ok(await chamar(P.tst, 'POST', '/api/fin/movimentos', { conta_bancaria_id: ctx.banco, sentido: 'SAIDA', valor: 50, data: '2026-12-07', conta_id: await conta('5.2.02'), descricao: 'TARIFA PACOTE' }), 201);
  assert.equal(Number((await resumo()).caixa), 23250);
  assert.equal(await saldoConta('5.2.02'), 50);
  // Conta de banco não serve de contrapartida do avulso.
  const bancoContabil = ok(await chamar(P.tst, 'GET', '/api/fin/contas-bancarias')).find((b) => b.id === ctx.banco).conta_contabil_id;
  assert.equal((await chamar(P.tst, 'POST', '/api/fin/movimentos', { conta_bancaria_id: ctx.banco, sentido: 'SAIDA', valor: 1, data: '2026-12-07', conta_id: bancoContabil, descricao: 'x' })).status, 400);
});

test('T12: pagamento acima do título vira adiantamento, depois alocado em outro título', async () => {
  await baixa({ sentido: 'PAGAMENTO', data: '2026-12-08', conta_bancaria_id: ctx.banco, itens: [{ titulo_id: ctx.pag.Aluguel.id, principal: 2500 }] });
  assert.equal(ok(await chamar(P.tst, 'GET', `/api/fin/titulos/${ctx.pag.Aluguel.id}`)).status, 'LIQUIDADO');
  let ad = ok(await chamar(P.tst, 'GET', '/api/fin/adiantamentos'));
  assert.equal(ad.length, 1);
  assert.equal(Number(ad[0].saldo), 500);
  assert.equal(await saldoConta('1.3.01'), 500);
  const novo = await titulo({ tipo: 'PAGAR', fornecedor_id: ctx.forn, descricao: 'Material de escritório', valor: 300, conta_id: await conta('4.23.03'), emissao: '2026-12-08', vencimento: '2026-12-20' });
  ok(await chamar(P.tst, 'POST', '/api/fin/alocacoes', { adiantamento_id: ad[0].id, titulo_id: novo.id, data: '2026-12-08' }), 201);
  assert.equal(ok(await chamar(P.tst, 'GET', `/api/fin/titulos/${novo.id}`)).status, 'LIQUIDADO');
  ad = ok(await chamar(P.tst, 'GET', '/api/fin/adiantamentos'));
  assert.equal(Number(ad[0].saldo), 200);
  assert.equal(await saldoConta('1.3.01'), 200);
});

test('T13: estorno da baixa reabre o título e devolve o caixa, sem apagar nada', async () => {
  const antes = await resumo();
  ok(await chamar(P.tst, 'POST', `/api/fin/baixas/${ctx.bxInternet.id}/estornar`, { motivo: 'Pagamento lançado na conta errada' }));
  const depois = await resumo();
  assert.equal(Number(depois.a_pagar), Number(antes.a_pagar) + 250);
  assert.equal(Number(depois.caixa), Number(antes.caixa) + 250);
  const razao = ok(await chamar(P.tst, 'GET', '/api/fin/razao'));
  assert.ok(razao.some((l) => l.chave === `baixa:${ctx.bxInternet.id}`));
  assert.ok(razao.some((l) => l.chave === `estorno:baixa:${ctx.bxInternet.id}`));
  assert.equal((await chamar(P.tst, 'POST', `/api/fin/baixas/${ctx.bxInternet.id}/estornar`, { motivo: 'De novo, por engano' })).status, 400);
  // Com baixa, o título não é cancelado; sem baixa, é (e o lançamento é estornado).
  const terc = ok(await chamar(P.tst, 'GET', `/api/fin/titulos/${ctx.pag['Serviços terceirizados'].id}`));
  assert.equal((await chamar(P.tst, 'POST', `/api/fin/titulos/${terc.id}/cancelar`, { motivo: 'Não vale mais', versao: terc.versao })).status, 400);
  const lic = ok(await chamar(P.tst, 'GET', `/api/fin/titulos/${ctx.pag['Licenças'].id}`));
  ok(await chamar(P.tst, 'POST', `/api/fin/titulos/${lic.id}/cancelar`, { motivo: 'Licença não renovada', versao: lic.versao }));
  assert.equal(await saldoConta('4.23.02'), 0);
});

test('T9: o razão é imutável e todo lançamento fecha', async () => {
  const bal = await balancete();
  assert.ok(bal.fecha, `balancete não fecha: ${bal.total_debito} × ${bal.total_credito}`);
  const db = await obterBanco();
  await assert.rejects(db.query('update fin_lancamentos set historico = $1', ['mexido']), /imutável/);
  await assert.rejects(db.query('delete from fin_lancamento_linhas'), /imutável/);
  const pl = (await db.query("select id from fin_contas where codigo = '2.9.01'")).rows[0].id;
  const aluguel = (await db.query("select id from fin_contas where codigo = '4.20.03'")).rows[0].id;
  await assert.rejects(db.tx((q) => lancar(q, null, {
    data: '2026-12-01', evento: 'X', origem: 'teste', chave: 'teste:desbalanceado', linhas: [{ conta_id: pl, debito: 100 }, { conta_id: aluguel, credito: 99 }],
  })), /não fecha/);
  // Direto no banco, sem passar pela regra: o banco recusa no fim da transação.
  await assert.rejects(db.tx(async (q) => {
    const l = (await q.query("insert into fin_lancamentos (data, evento, origem, chave) values ('2026-12-01', 'X', 'teste', 'teste:direto') returning id")).rows[0];
    await q.query('insert into fin_lancamento_linhas (lancamento_id, conta_id, debito) values ($1, $2, 10)', [l.id, aluguel]);
    await q.query('insert into fin_lancamento_linhas (lancamento_id, conta_id, credito) values ($1, $2, 9)', [l.id, pl]);
  }), /não fecha/);
});

test('T15 e T16: rateio precisa somar 100%; recorrência não gera duas vezes', async () => {
  const r = await chamar(P.tst, 'POST', '/api/fin/titulos', {
    tipo: 'PAGAR', fornecedor_id: ctx.forn, descricao: 'x', valor: 100, conta_id: await conta('4.20.03'), vencimento: '2026-12-20', rateio: [{ percentual: 50 }, { percentual: 49 }],
  });
  assert.equal(r.status, 400);
  assert.match(r.corpo.erro, /100%/);
  ok(await chamar(P.tst, 'POST', '/api/fin/recorrencias', { tipo: 'PAGAR', fornecedor_id: ctx.forn, descricao: 'Internet mensal', valor: 250, conta_id: await conta('4.20.01'), dia: 10, inicio: '2027-01-01' }), 201);
  const g1 = ok(await chamar(P.tst, 'POST', '/api/fin/recorrencias/gerar', { ate: '2027-03-31' }));
  assert.equal(g1.criados, 3);
  const g2 = ok(await chamar(P.tst, 'POST', '/api/fin/recorrencias/gerar', { ate: '2027-03-31' }));
  assert.equal(g2.criados, 0);
  // Previsto não conta no a pagar nem lança; confirmado, passa a valer.
  const antes = await resumo();
  const lista = ok(await chamar(P.tst, 'GET', '/api/fin/titulos?tipo=PAGAR')).filter((t) => t.status === 'PREVISTO');
  assert.equal(lista.length, 3);
  ok(await chamar(P.tst, 'POST', `/api/fin/titulos/${lista[0].id}/confirmar`, { versao: lista[0].versao }));
  assert.equal(Number((await resumo()).a_pagar), Number(antes.a_pagar) + 250);
});

test('transferência entre contas não é receita nem despesa; correção do saldo inicial por estorno', async () => {
  const b2 = ok(await chamar(P.tst, 'POST', '/api/fin/contas-bancarias', { nome: 'Aplicação Teste', tipo: 'APLICACAO', abertura_data: '2026-12-01', saldo_inicial: 0 }), 201);
  const antes = await resumo();
  const despesas = await saldoConta('4');
  ok(await chamar(P.tst, 'POST', '/api/fin/transferencias', { origem_id: ctx.banco, destino_id: b2.id, valor: 1000, data: '2026-12-09' }), 201);
  const depois = await resumo();
  assert.equal(depois.caixa, antes.caixa);
  assert.equal(Number(depois.contas.find((c) => c.id === b2.id).saldo), 1000);
  assert.equal(await saldoConta('4'), despesas);
  const b = ok(await chamar(P.tst, 'GET', '/api/fin/contas-bancarias')).find((x) => x.id === ctx.banco);
  assert.equal((await chamar(P.tst, 'PUT', `/api/fin/contas-bancarias/${b.id}`, { saldo_inicial: 12000, versao: b.versao })).status, 400); // pede motivo
  ok(await chamar(P.tst, 'PUT', `/api/fin/contas-bancarias/${b.id}`, { saldo_inicial: 12000, versao: b.versao, motivo: 'Saldo do extrato era 12 mil' }));
  assert.equal(Number((await resumo()).caixa), Number(depois.caixa) + 2000);
  assert.equal(await saldoConta('2.9.01'), 12000);
  assert.ok((await balancete()).fecha);
});

test('Zerar simulação: apaga tudo (inclusive o razão) e volta ao plano inicial', async () => {
  assert.equal((await chamar(P.tst, 'POST', '/api/fin/zerar', { confirmacao: 'nao' })).status, 400);
  const area = ok(await chamar(P.tst, 'POST', '/api/fin/centros', { tipo: 'AREA', nome: 'Área Simulada' }), 201);
  assert.equal(area.tipo, 'AREA');
  ok(await chamar(P.tst, 'POST', '/api/fin/zerar', { confirmacao: 'ZERAR' }));
  const r = await resumo();
  assert.equal(Number(r.caixa), 0);
  assert.equal(Number(r.a_pagar), 0);
  assert.deepEqual(ok(await chamar(P.tst, 'GET', '/api/fin/pessoas')), []);
  assert.deepEqual(ok(await chamar(P.tst, 'GET', '/api/fin/centros')), []);
  assert.deepEqual(ok(await chamar(P.tst, 'GET', '/api/fin/razao?de=2000-01-01&ate=2100-01-01')), []);
  const plano = ok(await chamar(P.tst, 'GET', '/api/fin/contas'));
  assert.ok(plano.every((k) => k.semente));
  // Volta ao plano inicial, sem o plano genérico duplicado (fica inativo): só a estrutura Innomaker.
  assert.ok(plano.filter((k) => !k.ativo).every((k) => /^(3.(1|2|9)|4.[0-7])(.|$)|^6.1.01$/.test(k.codigo)));
  assert.ok(plano.find((k) => k.codigo === '4.20.03').ativo && !plano.find((k) => k.codigo === '4.2.01').ativo);
  // E dá para recomeçar.
  ok(await chamar(P.tst, 'POST', '/api/fin/contas-bancarias', { nome: 'Banco Novo', tipo: 'CORRENTE', abertura_data: '2026-12-01', saldo_inicial: 500 }), 201);
  assert.equal(Number((await resumo()).caixa), 500);
});
