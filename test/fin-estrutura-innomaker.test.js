import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.AUTH_MODE = 'dev'; process.env.DB_DRIVER = 'pglite'; process.env.PGLITE_DIR = 'memory://';
process.env.ROTINAS = 'off'; process.env.ADMIN_EMAILS = 'rebecacarvalho.innomaker@gmail.com';
const { semear } = await import('../src/db/seed.js');
const { criarServidor } = await import('../src/server.js');
const { obterBanco } = await import('../src/db/index.js');
const { GRUPOS_INNOMAKER } = await import('../src/lib/fin-innomaker.js');
let server, base, banco, cli, forn, a, b, plano, baixaCusto;
async function req(method, url, dados, email = 'rebecacarvalho.innomaker@gmail.com') {
  const r = await fetch(base + url, { method, headers: { Cookie: `dev_email=${email}`, 'Content-Type': 'application/json', 'X-Request-Id': crypto.randomUUID() }, body: dados ? JSON.stringify(dados) : undefined });
  const corpo = await r.json(); assert.ok(r.ok, `${url}: ${r.status} ${JSON.stringify(corpo)}`); return corpo;
}
const get = (u) => req('GET', u), post = (u, d) => req('POST', u, d);
const cid = (cod) => plano.find((k) => k.codigo === cod).id;
async function titulo(tipo, codigo, valor, mes = '01', projeto = a?.id) {
  return (await post('/api/fin/titulos', { tipo, descricao: `Teste ${codigo}`, conta_id: cid(codigo), valor,
    emissao: `2025-${mes}-01`, competencia: `2025-${mes}-01`, vencimento: `2025-${mes}-20`,
    ...(tipo === 'PAGAR' ? { fornecedor_id: forn.id } : { cliente_id: cli.id }),
    rateio: [{ projeto_id: projeto || '', valor }],
  }))[0];
}
const baixar = (t, valor, data) => post('/api/fin/baixas', { sentido: t.tipo === 'PAGAR' ? 'PAGAMENTO' : 'RECEBIMENTO', conta_bancaria_id: banco.id, data, itens: [{ titulo_id: t.id, principal: valor }] });
const dre = (extra = '') => get(`/api/fin/dre?modelo=innomaker&mes=2025-01${extra}`);
const linha = (r, codigo, coluna) => Number(r.linhas.find((l) => l.codigo === codigo).valores[coluna]);

before(async () => {
  await semear(); ({ server } = await criarServidor());
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`;
  plano = await get('/api/fin/contas');
  banco = await post('/api/fin/contas-bancarias', { nome: 'Conta de teste', tipo: 'CORRENTE', saldo_inicial: 2000, abertura_data: '2025-01-01' });
  cli = await post('/api/fin/pessoas', { nome: 'Cliente sintético', tipo: 'CLIENTE' });
  forn = await post('/api/fin/pessoas', { nome: 'Fornecedor sintético', tipo: 'FORNECEDOR' });
  a = await post('/api/fin/centros', { nome: 'Projeto de teste A', tipo: 'PROJETO' });
  b = await post('/api/fin/centros', { nome: 'Projeto de teste B', tipo: 'PROJETO' });
});
after(async () => { await new Promise((r) => server.close(r)); await (await obterBanco()).fechar(); });

test('estrutura contém somente categorias e não importa valores, pessoas ou projetos dos exemplos', async () => {
  assert.deepEqual(await get('/api/fin/titulos'), []);
  for (const [codigo, nome, tipo, natureza, dre, categorias] of GRUPOS_INNOMAKER) {
    const grupo = plano.find((c) => c.codigo === codigo);
    assert.equal(grupo.nome, nome); assert.equal(grupo.analitica, false);
    for (const [i, nomeConta] of categorias.entries()) {
      const conta = plano.find((c) => c.codigo === `${codigo}.${String(i + 1).padStart(2, '0')}`);
      assert.equal(conta.nome, nomeConta); assert.equal(conta.tipo, tipo); assert.equal(conta.natureza, natureza); assert.equal(conta.linha_dre, dre);
    }
  }
  assert.equal((await dre()).responsavel, '');
  assert.equal((await dre()).linhas.every((l) => l.valores['2025-01'] === null || Number(l.valores['2025-01']) === 0), true);
});

test('DRE Innomaker segue a planilha: bens materiais antes do EBITDA, gastos totais e diferença entre caixa e competência', async () => {
  const rec = await titulo('RECEBER', '3.10.01', 300); await baixar(rec, 150, '2025-02-10');
  const custo = await titulo('PAGAR', '4.10.01', 60); baixaCusto = await baixar(custo, 30, '2025-02-10');
  const pes = await titulo('PAGAR', '4.21.01', 100); await baixar(pes, 100, '2025-02-10');
  const adm = await titulo('PAGAR', '4.20.01', 20, '01', null); await baixar(adm, 20, '2025-01-03');
  const mkt = await titulo('PAGAR', '4.24.01', 5, '01', null); await baixar(mkt, 5, '2025-01-17');
  await titulo('PAGAR', '4.8.01', 10);
  const ativo = await titulo('PAGAR', '1.50.01', 240); await baixar(ativo, 240, '2025-01-20');
  const recFev = await titulo('RECEBER', '3.10.02', 50, '02', b.id); await baixar(recFev, 50, '2025-02-10');
  const pesFev = await titulo('PAGAR', '4.21.02', 60, '02'); await baixar(pesFev, 60, '2025-02-10');
  const r = await dre('&detalhamento=completo');
  assert.equal(linha(r, 'RB', '2025-01'), 300); assert.equal(linha(r, 'RB_1', '2025-01'), 300);
  assert.equal(linha(r, 'PES', '2025-01'), 100); assert.equal(linha(r, 'ADM', '2025-01'), 20);
  assert.equal(linha(r, 'MB', '2025-01'), 240); assert.equal(linha(r, 'BENS', '2025-01'), 240);
  // EBITDA = lucro bruto 240 − despesas 125 − bens 240; depois a depreciação de 10.
  assert.equal(linha(r, 'EBITDA', '2025-01'), -125); assert.equal(linha(r, 'DA', '2025-01'), 10);
  assert.equal(linha(r, 'RLQ', '2025-01'), -135); assert.equal(linha(r, 'GT', '2025-01'), 425);
  assert.deepEqual(r.linhas.filter((l) => !l.nivel && l.formato === 'MOEDA').map((l) => l.codigo),
    ['RB', 'CD', 'MB', 'ADM', 'PES', 'TER', 'MAT', 'MKT', 'BENS', 'EMP', 'EBITDA', 'DA', 'RF', 'IMP', 'RLQ', 'GT']);
  assert.deepEqual(r.cadastro_avisos, []); assert.equal(r.linhas.some((l) => l.erro), false);
  const caixa = await dre('&regime=caixa');
  assert.equal(linha(caixa, 'RB', '2025-01'), 0); assert.equal(linha(caixa, 'RLQ', '2025-01'), -265);
  const fevereiro = await get('/api/fin/dre?modelo=innomaker&regime=caixa&mes=2025-02');
  assert.equal(linha(fevereiro, 'RB', '2025-02'), 200); assert.equal(linha(fevereiro, 'CD', '2025-02'), 30);
  assert.equal(linha(fevereiro, 'RLQ', '2025-02'), 10);
});

test('trimestres, semestres e média usam todos os meses escolhidos, inclusive negativos e zeros', async () => {
  const r = await get('/api/fin/dre?modelo=innomaker&visao=trimestral&mes=2025-02');
  assert.equal(linha(r, 'RLQ', 'p1'), -145); assert.equal(linha(r, 'RLQ', 'p2'), 0);
  assert.equal(linha(r, 'RLQ', 'total'), -145); assert.equal(linha(r, 'RLQ', 'media'), -72.5);
  const sem = await dre('&visao=semestral'); assert.equal(linha(sem, 'RLQ', 'p1'), -145);
  const ano = await dre('&visao=anual&meses_media=12'); assert.equal(linha(ano, 'RLQ', 'media'), -12.08);
  const av = await get('/api/fin/dre?modelo=innomaker&visao=comparativo&mes=2025-02&analise=ambas');
  const lucro = av.linhas.find((l) => l.codigo === 'RLQ');
  assert.equal(lucro.analise_vertical['2025-01'], -45); // sobre as receitas operacionais
  assert.equal(lucro.analise_horizontal['2025-02'], 92.59);
  assert.equal(lucro.analise_horizontal.total, null);
  assert.equal(linha(av, 'MLP', 'media'), -41.43);
});

test('controle de gastos do mês separa renda, despesas esperadas e gasto não planejado', async () => {
  await req('PUT', '/api/fin/orcamento/celulas', { ano: 2025, itens: [1, 2].map((mes) => ({ conta_id: cid('4.21.01'), valor: 200, mes })) });
  const fev = await get('/api/fin/controle-gastos?ano=2025&mes=2');
  assert.equal(fev.de, '2025-02-01'); assert.equal(fev.ate, '2025-02-28');
  assert.deepEqual(fev.renda.linhas.map((l) => [l.nome, l.previsto, l.real]), [['Dinheiro inesperado', 0, 200]]);
  assert.deepEqual(fev.esperadas.linhas.map((l) => [l.codigo, l.previsto, l.real]), [['4.21.01', 200, 100]]);
  assert.deepEqual(fev.fixas.linhas, []);
  assert.deepEqual(fev.nao_planejado.itens.map((i) => [i.data, i.valor]).sort(), [['2025-02-10', 30], ['2025-02-10', 60]]);
  assert.ok(fev.nao_planejado.itens.every((i) => i.descricao.includes('Fornecedor sintético') && i.titulo));
  assert.equal(fev.nao_planejado.total, 90);
  assert.deepEqual(fev.resumo.map((l) => [l.nome, l.previsto, l.real, l.diferenca]),
    [['Renda total', 0, 200, 200], ['Despesas totais', 200, 190, -10], ['Renda geral', -200, 10, 210]]);
  const jan = await get('/api/fin/controle-gastos?ano=2025&mes=1');
  assert.equal(jan.nao_planejado.total, 25); assert.equal(jan.esperadas.total.real, 0);
  assert.equal(jan.resumo[1].real, 25);
});

test('controle de recursos não inclui abertura ou transferências e separa os rateios por projeto', async () => {
  await req('PUT', '/api/fin/orcamento/celulas', { ano: 2025, itens: [{ conta_id: cid('4.10.01'), projeto_id: a.id, valor: 80, mes: 2 }] });
  const r = await get('/api/fin/controle-projetos?ano=2025');
  const ra = r.linhas.find((p) => p.id === a.id), rb = r.linhas.find((p) => p.id === b.id);
  assert.equal(ra.recebido, 150); assert.equal(ra.gasto, 430); assert.equal(ra.saldo_recursos, -280);
  assert.equal(ra.planejado[1], 80); assert.equal(ra.meses[1], 190); assert.equal(ra.diferenca[1], -110);
  assert.equal(ra.planejado_total, 80); assert.equal(ra.diferenca_total, -350); assert.equal(rb.planejado_total, 0);
  assert.equal(r.linhas.find((p) => p.id === null).planejado, null); assert.equal(r.totais.planejado, 80);
  assert.equal(rb.recebido, 50); assert.equal(rb.saldo_recursos, 50);
  assert.equal(r.totais.gasto, 455);
  const receitas = await get('/api/fin/controle-receitas?de=2024&ate=2025');
  assert.equal(receitas.totais[2024], 0); assert.equal(receitas.totais[2025], 200); assert.equal(receitas.total, 200);
});

test('projeção de despesas fixas respeita início, fim e frequência sem gerar títulos', async () => {
  const antes = (await get('/api/fin/titulos')).length;
  await post('/api/fin/recorrencias', { tipo: 'PAGAR', descricao: 'Serviço mensal sintético', fornecedor_id: forn.id, conta_id: cid('4.20.01'), valor: 120, dia: 10, meses: 1, inicio: '2025-03-01', fim: '2025-08-31' });
  await post('/api/fin/recorrencias', { tipo: 'PAGAR', descricao: 'Renovação anual sintética', fornecedor_id: forn.id, conta_id: cid('4.23.02'), valor: 50, dia: 10, meses: 12, inicio: '2025-01-01' });
  const r = await get('/api/fin/despesas-fixas?ano=2025');
  assert.equal(r.total, 770); assert.equal(r.media_mensal, 64.17); assert.equal(r.meses[0], 50); assert.equal(r.meses[2], 120); assert.equal(r.meses[8], 0);
  assert.equal((await get('/api/fin/titulos')).length, antes);
});

test('controle de gastos põe a recorrência em despesas fixas, com o previsto e o pagamento do título', async () => {
  await post('/api/fin/recorrencias/gerar', { ate: '2025-03-31' });
  const servico = (await get('/api/fin/titulos?tipo=PAGAR')).find((t) => t.descricao.startsWith('Serviço mensal sintético') && t.vencimento.startsWith('2025-03'));
  await post(`/api/fin/titulos/${servico.id}/confirmar`, {}); await baixar(servico, 120, '2025-03-12');
  const mar = await get('/api/fin/controle-gastos?ano=2025&mes=3');
  assert.deepEqual(mar.fixas.linhas.map((l) => [l.nome, l.previsto, l.real]), [['Serviço mensal sintético', 120, 120]]);
  assert.equal(mar.nao_planejado.total, 0); assert.equal(mar.resumo[1].previsto, 120); assert.equal(mar.resumo[1].real, 120);
  const jan = await get('/api/fin/controle-gastos?ano=2025&mes=1');
  assert.deepEqual(jan.fixas.linhas.map((l) => [l.nome, l.previsto, l.real]), [['Renovação anual sintética', 50, 0]]);
});

test('rateios parciais em centavos não multiplicam ou perdem dinheiro na DRE de caixa', async () => {
  const t = (await post('/api/fin/titulos', { tipo: 'RECEBER', descricao: 'Centavos rateados', conta_id: cid('3.10.03'), cliente_id: cli.id, valor: 0.02,
    emissao: '2025-04-01', competencia: '2025-04-01', vencimento: '2025-04-01', rateio: [{ projeto_id: a.id, valor: 0.01 }, { projeto_id: b.id, valor: 0.01 }] }))[0];
  await baixar(t, 0.01, '2025-04-01');
  const r = await get('/api/fin/dre?modelo=innomaker&regime=caixa&visao=projeto&mes=2025-04');
  assert.equal(linha(r, 'RB', 'total'), 0.01);
  assert.equal(Object.entries(r.linhas.find((l) => l.codigo === 'RB').valores).filter(([k]) => k !== 'total').reduce((s, [, v]) => s + Math.round(Number(v) * 100), 0), 1);
});

test('estorno posterior reduz o mês do estorno, preservando o histórico da baixa na visão caixa', async () => {
  await post(`/api/fin/baixas/${baixaCusto.id}/estornar`, { motivo: 'Reversão sintética para teste', data: '2025-03-02' });
  const fev = await get('/api/fin/dre?modelo=innomaker&regime=caixa&mes=2025-02');
  const mar = await get('/api/fin/dre?modelo=innomaker&regime=caixa&mes=2025-03');
  assert.equal(linha(fev, 'CD', '2025-02'), 30); assert.equal(linha(mar, 'CD', '2025-03'), -30);
  const r = await get('/api/fin/controle-projetos?ano=2025');
  assert.equal(r.linhas.find((p) => p.id === a.id).meses[2], -30);
});

test('depreciação linear reconhece despesa sem caixa ou dívida e respeita valor residual em centavos', async () => {
  const caixaAntes = Number((await get('/api/fin/resumo')).caixa), titulosAntes = (await get('/api/fin/titulos')).length;
  const a = await post('/api/fin/ativos', { nome: 'Bem sintético já existente', origem_aquisicao: 'ABERTURA', data_aquisicao: '2025-06-01',
    mes_inicio: '2025-06', valor_aquisicao: 120, valor_residual: 20, vida_util_meses: 3,
    conta_ativo_id: cid('1.50.01'), conta_despesa_id: cid('4.8.01'), conta_acumulada_id: cid('1.5.09') });
  const primeiro = await post(`/api/fin/ativos/${a.id}/depreciar`, { mes: '2025-06' });
  assert.equal(Number(primeiro.valor), 33.34);
  assert.equal((await post(`/api/fin/ativos/${a.id}/depreciar`, { mes: '2025-06' })).id, primeiro.id);
  await post(`/api/fin/ativos/${a.id}/depreciar`, { mes: '2025-07' });
  await post(`/api/fin/ativos/${a.id}/depreciar`, { mes: '2025-08' });
  const ativo = (await get('/api/fin/ativos')).find((x) => x.id === a.id);
  assert.equal(Number(ativo.depreciado), 100); assert.equal(Number(ativo.valor_contabil), 20);
  assert.equal(Number((await get('/api/fin/resumo')).caixa), caixaAntes); assert.equal((await get('/api/fin/titulos')).length, titulosAntes);
  const comp = await get('/api/fin/dre?modelo=innomaker&mes=2025-06');
  const caixa = await get('/api/fin/dre?modelo=innomaker&mes=2025-06&regime=caixa');
  assert.equal(linha(comp, 'DA', '2025-06'), 33.34); assert.equal(linha(caixa, 'DA', '2025-06'), 0);
});

test('ativo vinculado a compra confirmada não duplica aquisição nem permite alocar além do título', async () => {
  const t = (await get('/api/fin/titulos?tipo=PAGAR')).find((t) => t.conta_id === cid('1.50.01'));
  const dados = { nome: 'Compra sintética já reconhecida', origem_aquisicao: 'TITULO', titulo_id: t.id, data_aquisicao: '2025-01-20', mes_inicio: '2025-01',
    valor_aquisicao: 240, valor_residual: 0, vida_util_meses: 12, conta_ativo_id: cid('1.50.01'), conta_despesa_id: cid('4.8.01'), conta_acumulada_id: cid('1.5.09') };
  const antes = await dre();
  await post('/api/fin/ativos', dados);
  assert.equal(linha(await dre(), 'BENS', '2025-01'), linha(antes, 'BENS', '2025-01'));
  const r = await fetch(base + '/api/fin/ativos', { method: 'POST', headers: { Cookie: 'dev_email=rebecacarvalho.innomaker@gmail.com', 'Content-Type': 'application/json', 'X-Request-Id': crypto.randomUUID() }, body: JSON.stringify({ ...dados, valor_aquisicao: 1 }) });
  assert.equal(r.status, 400);
});

test('PIS/COFINS/ISS e IRPJ/CSLL somam numa linha só de imposto, descontada uma vez do lucro líquido', async () => {
  await titulo('RECEBER', '3.10.03', 100, '11');
  await titulo('PAGAR', '3.90.03', 5, '11');
  await titulo('PAGAR', '6.10.01', 2, '11');
  await titulo('PAGAR', '6.10.02', 1, '11');
  const r = await get('/api/fin/dre?modelo=innomaker&mes=2025-11');
  assert.equal(linha(r, 'IMP', '2025-11'), 8); assert.equal(linha(r, 'EBITDA', '2025-11'), 100);
  assert.equal(linha(r, 'RLQ', '2025-11'), 92); assert.equal(linha(r, 'GT', '2025-11'), 8);
});

const bruto = async (method, url, dados) => {
  const r = await fetch(base + url, { method, headers: { Cookie: 'dev_email=rebecacarvalho.innomaker@gmail.com', 'Content-Type': 'application/json', 'X-Request-Id': crypto.randomUUID() }, body: dados ? JSON.stringify(dados) : undefined });
  return { status: r.status, corpo: await r.json() };
};
const dreDez = () => get('/api/fin/dre?modelo=innomaker&mes=2025-12&detalhamento=completo');

test('DRE sem linhas repetidas; conta fora do plano aparece para reclassificar e o Reclassificar move o valor', async () => {
  const db = await obterBanco();
  const codigos = (await dre()).linhas.map((l) => l.codigo);
  for (const c of ['ADM_OUT', 'PES_OUT', 'TER_OUT', 'MAT_OUT', 'MKT_OUT', 'GASTOS', 'TRIBUTOS']) assert.ok(!codigos.includes(c), c);
  assert.equal(plano.find((k) => k.codigo === '4.2.01').ativo, false);
  assert.equal(plano.find((k) => k.codigo === '4.8.01').ativo, true);
  // Título antigo numa conta genérica (anterior ao plano único).
  await db.query("update fin_contas set ativo = true where codigo = '4.2.01'");
  const antigo = await titulo('PAGAR', '4.2.01', 70, '12');
  await db.query("update fin_contas set ativo = false where codigo = '4.2.01'");
  let r = await dreDez();
  assert.equal(linha(r, 'OUT_DO', '2025-12'), 70);
  assert.deepEqual(r.contas_fora_do_plano.map((c) => [c.codigo, Number(c.valor)]), [['4.2.01', 70]]);
  await post(`/api/fin/titulos/${antigo.id}/reclassificar`, { conta_id: cid('4.20.03'), versao: antigo.versao });
  r = await dreDez();
  assert.equal(linha(r, 'OUT_DO', '2025-12'), 0); assert.equal(linha(r, 'ADM_3', '2025-12'), 70);
  assert.deepEqual(r.contas_fora_do_plano, []);
  // Reclassificar de novo e cancelar depois: cada passo estorna o lançamento vigente.
  await post(`/api/fin/titulos/${antigo.id}/reclassificar`, { conta_id: cid('4.20.01'), versao: (await get(`/api/fin/titulos/${antigo.id}`)).versao, motivo: 'era internet' });
  r = await dreDez();
  assert.equal(linha(r, 'ADM_3', '2025-12'), 0); assert.equal(linha(r, 'ADM_1', '2025-12'), 70);
  assert.equal((await bruto('POST', `/api/fin/titulos/${antigo.id}/reclassificar`, { conta_id: cid('4.20.01'), versao: (await get(`/api/fin/titulos/${antigo.id}`)).versao })).status, 400);
  await post(`/api/fin/titulos/${antigo.id}/cancelar`, { motivo: 'Cancelamento depois da reclassificação', versao: (await get(`/api/fin/titulos/${antigo.id}`)).versao });
  // O cancelamento estorna na data dele; somando tudo, a despesa do título zera no razão.
  const saldo = (await db.query(`select coalesce(sum(l.debito - l.credito), 0) as s from fin_lancamento_linhas l
    join fin_lancamentos h on h.id = l.lancamento_id join fin_contas k on k.id = l.conta_id
    where h.origem = 'fin_titulos' and h.origem_id = $1 and k.codigo like '4.%'`, [antigo.id])).rows[0].s;
  assert.equal(Number(saldo), 0);
  const n = (await db.query("select count(*)::int as n from fin_lancamentos where origem = 'fin_titulos' and origem_id = $1", [antigo.id])).rows[0].n;
  assert.equal(n, 6); // três lançamentos e três estornos: nada apagado
});

test('receita e custo de projeto exigem projeto; o favorecido guarda a categoria padrão e a última usada', async () => {
  const base = { emissao: '2025-12-01', competencia: '2025-12-01', vencimento: '2025-12-20', valor: 10 };
  let r = await bruto('POST', '/api/fin/titulos', { ...base, tipo: 'RECEBER', descricao: 'Sem projeto', conta_id: cid('3.10.01'), cliente_id: cli.id });
  assert.equal(r.status, 400); assert.match(r.corpo.erro, /projeto/);
  r = await bruto('POST', '/api/fin/titulos', { ...base, tipo: 'PAGAR', descricao: 'Sem projeto', conta_id: cid('4.10.01'), fornecedor_id: forn.id });
  assert.equal(r.status, 400);
  r = await bruto('POST', '/api/fin/recorrencias', { tipo: 'RECEBER', descricao: 'Contrato sem projeto', cliente_id: cli.id, conta_id: cid('3.10.03'), valor: 10, dia: 5, meses: 1, inicio: '2025-12-01' });
  assert.equal(r.status, 400);
  await post('/api/fin/titulos', { ...base, tipo: 'PAGAR', descricao: 'Honorários', conta_id: cid('4.22.01'), fornecedor_id: forn.id, salvar_padrao: true });
  const p = (await get('/api/fin/pessoas?tipo=FORNECEDOR')).find((x) => x.id === forn.id);
  assert.equal(p.conta_padrao_id, cid('4.22.01')); assert.equal(p.ultima_conta_id, cid('4.22.01'));
});

test('recorrência com categoria fora do plano não gera título e é apontada para ajuste', async () => {
  const db = await obterBanco();
  const rec = await post('/api/fin/recorrencias', { tipo: 'PAGAR', descricao: 'Celular corporativo', fornecedor_id: forn.id, conta_id: cid('4.20.02'), valor: 40, dia: 15, meses: 1, inicio: '2025-03-01' });
  await db.query("update fin_contas set ativo = false where codigo = '4.20.02'");
  try {
    const r = await post('/api/fin/recorrencias/gerar', { ate: '2025-03-31' });
    assert.deepEqual(r.pendentes, ['Celular corporativo']);
    const lista = await get('/api/fin/recorrencias');
    assert.equal(lista.find((x) => x.id === rec.id).conta_ativa, false);
    await req('PUT', `/api/fin/recorrencias/${rec.id}`, { versao: rec.versao, conta_id: cid('4.20.01') });
    assert.deepEqual((await post('/api/fin/recorrencias/gerar', { ate: '2025-03-31' })).pendentes, []);
  } finally {
    await db.query("update fin_contas set ativo = true where codigo = '4.20.02'");
  }
});

test('visão geral: cada dia da régua do caixa separa o que entra e o que sai, e conta os títulos fora do plano', async () => {
  const db = await obterBanco();
  const c = (v) => Math.round(Number(v) * 100);
  let r = await get('/api/fin/dashboard');
  const { serie } = r.projecao;
  assert.equal(serie.length, 31);
  // O atrasado entra hoje: o primeiro dia soma o saldo aberto de tudo que já venceu.
  assert.ok(c(r.pagar.vencido) > 0);
  assert.ok(c(serie[0].entrada) >= c(r.receber.vencido));
  assert.ok(c(serie[0].saida) >= c(r.pagar.vencido));
  let anterior = c(r.caixa);
  for (const d of serie) {
    assert.ok(c(d.entrada) >= 0 && c(d.saida) >= 0, d.data);
    assert.equal(c(d.saldo), anterior + c(d.entrada) - c(d.saida), d.data);
    anterior = c(d.saldo);
  }
  assert.equal(c(r.projecao.saldo_30), anterior);
  const antes = r.fora_do_plano.PAGAR;
  await db.query("update fin_contas set ativo = true where codigo = '4.2.01'");
  const antigo = await titulo('PAGAR', '4.2.01', 30, '11');
  await db.query("update fin_contas set ativo = false where codigo = '4.2.01'");
  assert.equal((await get('/api/fin/dashboard')).fora_do_plano.PAGAR, antes + 1);
  await post(`/api/fin/titulos/${antigo.id}/reclassificar`, { conta_id: cid('4.20.03'), versao: antigo.versao });
  assert.equal((await get('/api/fin/dashboard')).fora_do_plano.PAGAR, antes);
});

test('pagamentos e recebimentos trazem os projetos dos títulos baixados, para o filtro por projeto', async () => {
  const t = await titulo('PAGAR', '4.20.03', 25, '10', b.id);
  await baixar(t, 25, '2025-10-20');
  const baixa = (await get('/api/fin/baixas')).find((x) => x.itens.some((i) => i.titulo_id === t.id));
  assert.deepEqual(baixa.projetos, [b.id]);
  const semProjeto = await titulo('PAGAR', '4.20.03', 5, '10', '');
  await baixar(semProjeto, 5, '2025-10-21');
  assert.deepEqual((await get('/api/fin/baixas')).find((x) => x.itens.some((i) => i.titulo_id === semProjeto.id)).projetos, []);
  assert.ok(Array.isArray(await get('/api/fin/aprovacoes')));
});

test('"Já está pago" lança e paga numa só gravação; parcelado ou só previsto é recusado sem gravar nada', async () => {
  const saldo = async () => Math.round(Number((await get('/api/fin/contas-bancarias')).find((c) => c.id === banco.id).saldo) * 100);
  const quantos = async () => (await get('/api/fin/titulos')).length;
  const base = { tipo: 'PAGAR', descricao: 'Conta já paga', conta_id: cid('4.20.03'), fornecedor_id: forn.id, valor: 12.5,
    emissao: '2025-09-01', competencia: '2025-09-01', vencimento: '2025-09-10', rateio: [{ projeto_id: a.id, valor: 12.5 }] };
  const [caixa, total] = [await saldo(), await quantos()];
  const [t] = await post('/api/fin/titulos', { ...base, pago: { conta_bancaria_id: banco.id, data: '2025-09-08' } });
  const pago = (await get('/api/fin/titulos')).find((x) => x.id === t.id);
  assert.equal(pago.status, 'LIQUIDADO');
  assert.equal(Number(pago.saldo), 0);
  assert.equal(await saldo(), caixa - 1250);
  const baixa = (await get('/api/fin/baixas')).find((x) => x.itens.some((i) => i.titulo_id === t.id));
  assert.equal(baixa.data.slice(0, 10), '2025-09-08');

  const [caixa2, total2] = [await saldo(), await quantos()];
  assert.equal(total2, total + 1);
  let r = await bruto('POST', '/api/fin/titulos', { ...base, valor: 20, rateio: [{ projeto_id: a.id, valor: 20 }],
    parcelas: [{ vencimento: '2025-09-10', valor: 10 }, { vencimento: '2025-10-10', valor: 10 }], pago: { conta_bancaria_id: banco.id } });
  assert.equal(r.status, 400); assert.match(r.corpo.erro, /parcelada/);
  r = await bruto('POST', '/api/fin/titulos', { ...base, previsto: true, pago: { conta_bancaria_id: banco.id } });
  assert.equal(r.status, 400); assert.match(r.corpo.erro, /prevista/);
  assert.equal(await quantos(), total2);
  assert.equal(await saldo(), caixa2);
});
