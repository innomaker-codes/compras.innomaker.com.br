// Virada do Financeiro para os registros reais. Chamado por deploy/importacao/financeiro-real.sh,
// que faz o backup do banco e a cópia das tabelas do Financeiro antes de qualquer gravação.
//
//   node scripts/financeiro-real.js conferir [AAAA-MM-DD]     mostra o que aconteceria; não grava nada
//   node scripts/financeiro-real.js copia                     cópia de todas as tabelas fin_* em JSON (saída padrão)
//   node scripts/financeiro-real.js limpar --confirmado       tira só os lançamentos de teste (cadastros ficam)
//   node scripts/financeiro-real.js ligar AAAA-MM-DD --confirmado [--manter]
//
// Nada de compras, pagamentos, reembolsos, documentos, plano de contas, contas bancárias, cadastros
// ou configurações é apagado. Cada etapa roda numa transação só: qualquer erro desfaz tudo.

const [modo = 'conferir', ...resto] = process.argv.slice(2);
const confirmado = resto.includes('--confirmado');
const manter = resto.includes('--manter');
const datas = resto.filter((a) => !a.startsWith('--'));
const inicio = datas[0] || '2026-01-01';

// Na cópia, a saída padrão é só o JSON: qualquer outra mensagem vai para a saída de erro.
if (modo === 'copia') console.log = (...a) => console.error(...a);

const { obterBanco } = await import('../src/db/index.js');
const {
  finReal, pendencias, limparLancamentosDeTeste, contarTabelas, ligarFinanceiroReal,
  TABELAS_MANTIDAS, TABELAS_LANCAMENTOS, NOME_FORMA, CONTA_A_CLASSIFICAR,
} = await import('../src/lib/fin-real.js');
const { ativarPreservando, resumoFontes } = await import('../src/lib/fin-virada.js');

const db = await obterBanco();
const PREVIA = new Error('PREVIA');

const reais = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dataBR = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—');
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const NOMES = {
  fin_contas: 'plano de contas', fin_contas_bancarias: 'contas bancárias', fin_pessoas: 'clientes, fornecedores e colaboradores',
  fin_centros: 'áreas e projetos', fin_recorrencias: 'contas recorrentes', fin_orcamentos: 'orçamentos', fin_regras: 'regras do extrato',
  fin_ativos: 'bens', fin_arquivos: 'arquivos enviados', fin_comprovantes: 'comprovantes enviados', fin_auditoria: 'histórico de alterações',
  fin_titulos: 'contas a pagar e a receber', fin_baixas: 'pagamentos e recebimentos', fin_movimentos: 'movimentos de caixa',
  fin_lancamentos: 'lançamentos do razão', fin_lancamento_linhas: 'linhas do razão', fin_extratos: 'extratos importados',
  fin_extrato_itens: 'linhas de extrato', fin_conciliacoes: 'conciliações', fin_transferencias: 'transferências',
  fin_aprovacoes: 'aprovações', fin_compromissos: 'compromissos', fin_titulo_rateios: 'rateios', fin_baixa_itens: 'itens de pagamento',
  fin_alocacoes: 'adiantamentos usados', fin_ativo_depreciacoes: 'depreciações', fin_checkpoints: 'saldos conferidos',
  fin_conciliacao_fechamentos: 'fechamentos de conciliação', fin_sync_pendentes: 'fila de compras e reembolsos', fin_cfg: 'configurações',
};
const nome = (t) => NOMES[t] || t.replace(/^fin_(sim_)?/, '').replaceAll('_', ' ') + (t.startsWith('fin_sim_') ? ' (simulação antiga)' : '');

function validarData(d) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) !== d) {
    throw new Error(`Data inválida: ${d}. Use AAAA-MM-DD, por exemplo 2026-01-01.`);
  }
}

// Lançamentos feitos à mão no Financeiro (sem contar os saldos iniciais das contas bancárias).
async function lancamentosAMao(q) {
  const r = (await q.query(`select
      (select count(*)::int from fin_titulos) as titulos,
      (select count(*)::int from fin_baixas) as baixas,
      (select count(*)::int from fin_movimentos where tipo <> 'ABERTURA') as movimentos,
      (select count(*)::int from fin_transferencias) as transferencias,
      (select count(*)::int from fin_extratos) as extratos`)).rows[0];
  const exemplos = (await q.query(`select t.codigo, t.tipo, t.descricao, t.valor, t.vencimento::text as vencimento, t.origem
      from fin_titulos t order by t.id limit 15`)).rows;
  return { ...r, total: r.titulos + r.baixas + r.movimentos + r.transferencias + r.extratos, exemplos };
}

async function contasBancarias(q, inicioData) {
  const vespera = new Date(Date.parse(`${inicioData}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  const linhas = (await q.query('select id, nome, ativo, abertura_data::text as abertura, saldo_inicial, formas from fin_contas_bancarias order by ativo desc, nome')).rows;
  return { vespera, linhas };
}

// Pagamentos desde o início sem dizer de qual banco saiu o dinheiro: entram no caixa quando o banco for escolhido
// em Financeiro › Acertos (não impedem a ligação).
async function pagamentosSemBanco(q, inicioData) {
  return (await q.query(`select forma, count(*)::int as n, coalesce(sum(valor), 0) as valor from pagamentos
      where not anulado and data >= $1 and conta_bancaria_id is null group by forma order by forma`, [inicioData])).rows;
}

async function resultadoDaLigacao(q) {
  const titulos = (await q.query(`select t.origem, count(*)::int as n, coalesce(sum(t.valor), 0) as valor
      from fin_titulos t where t.origem in ('COMPRA', 'REEMBOLSO') and t.cancelado_em is null group by t.origem`)).rows;
  const classificar = (await q.query(`select count(*)::int as n, coalesce(sum(t.valor), 0) as valor from fin_titulos t
      join fin_contas k on k.id = t.conta_id where k.codigo = $1 and t.cancelado_em is null`, [CONTA_A_CLASSIFICAR])).rows[0];
  const porMes = (await q.query(`select to_char(b.data, 'YYYY-MM') as mes, count(*)::int as n, coalesce(sum(b.valor), 0) as valor
      from fin_baixas b where b.chave like 'pagamento:%' and b.estornada_em is null group by 1 order by 1`)).rows;
  const entradas = (await q.query(`select count(*)::int as n, coalesce(sum(m.valor), 0) as valor from fin_movimentos m
      where m.chave like 'devolucao-compra:%' or m.chave like 'estorno-reembolso:%'`)).rows[0];
  return { titulos, classificar, porMes, entradas };
}

function imprimirLimpeza(antes, mao) {
  console.log('\n1. Lançamentos de teste que a limpeza tira');
  if (!mao.total) {
    console.log('   Nenhum. Só existem os saldos iniciais das contas bancárias (eles ficam).');
    return;
  }
  for (const t of TABELAS_LANCAMENTOS) if (antes[t]) console.log(`   ${nome(t)}: ${antes[t]}`);
  console.log('   (os saldos iniciais das contas bancárias entram nessa conta: saem e são lançados de novo na hora)');
  if (mao.exemplos.length) {
    console.log('   Exemplos das contas que saem (confira se são mesmo de teste):');
    for (const e of mao.exemplos) console.log(`     ${e.codigo}  ${e.tipo === 'PAGAR' ? 'a pagar' : 'a receber'}  ${reais(e.valor)}  vence ${dataBR(e.vencimento)}  ${e.descricao}`);
    if (mao.titulos > mao.exemplos.length) console.log(`     ... e mais ${mao.titulos - mao.exemplos.length}.`);
  }
  console.log('   O que fica (não é apagado):');
  for (const t of TABELAS_MANTIDAS) console.log(`     ${nome(t)}: ${antes[t]}`);
}

function imprimirBancos(b) {
  console.log(`\n2. Contas bancárias (o saldo inicial deve ser o de ${dataBR(b.vespera)})`);
  if (!b.linhas.length) console.log('   Nenhuma conta bancária cadastrada. Cadastre em Financeiro › Caixa e bancos antes de ligar.');
  for (const c of b.linhas) {
    const aviso = c.ativo && c.abertura !== b.vespera ? `   <- a data do saldo inicial deveria ser ${dataBR(b.vespera)}` : '';
    console.log(`   ${c.nome}${c.ativo ? '' : ' (desativada)'}: ${reais(c.saldo_inicial)} em ${dataBR(c.abertura)}${aviso}`);
    console.log(`     aceita: ${(c.formas || []).map((x) => NOME_FORMA[x] || x).join(', ') || 'nenhuma forma marcada'}`);
  }
}

function imprimirSemBanco(formas) {
  console.log('\n3. Pagamentos já feitos sem banco');
  if (!formas.length) { console.log('   Nenhum: todos dizem de qual banco saiu o dinheiro.'); return; }
  for (const f of formas) console.log(`   ${NOME_FORMA[f.forma] || f.forma}: ${f.n} pagamento(s), ${reais(f.valor)}`);
  console.log('   Eles entram no caixa depois de escolher o banco em Financeiro › Acertos (dá para marcar vários de uma vez).');
  console.log('   Isso não impede ligar.');
}

function imprimirResultado(r) {
  console.log('\n4. O que entra no Financeiro');
  const t = Object.fromEntries(r.titulos.map((x) => [x.origem, x]));
  console.log(`   Contas a pagar de compras: ${t.COMPRA?.n || 0} (${reais(t.COMPRA?.valor)})`);
  console.log(`   Contas de reembolsos: ${t.REEMBOLSO?.n || 0} (${reais(t.REEMBOLSO?.valor)})`);
  if (r.classificar.n) console.log(`   Sem linha da DRE (a classificar): ${r.classificar.n} (${reais(r.classificar.valor)}), para escolher em Financeiro › Acertos`);
  console.log('   Pagamentos que entram no caixa, por mês:');
  if (!r.porMes.length) console.log('     nenhum');
  for (const m of r.porMes) console.log(`     ${MESES[Number(m.mes.slice(5)) - 1]}/${m.mes.slice(0, 4)}: ${m.n} (${reais(m.valor)})`);
  if (r.entradas.n) console.log(`   Devoluções e estornos recebidos: ${r.entradas.n} (${reais(r.entradas.valor)})`);
}

function imprimirPendencias(lista) {
  const comErro = lista.filter((p) => p.erro);
  console.log('\n5. Pendências');
  if (!comErro.length) { console.log('   Nenhuma.'); return; }
  console.log(`   ${comErro.length} registro(s) não entrariam. Resolva antes de ligar:`);
  for (const p of comErro.slice(0, 40)) console.log(`   - ${p.rotulo || `${p.entidade} ${p.registro_id}`}: ${p.erro}`);
  if (comErro.length > 40) console.log(`   ... e mais ${comErro.length - 40}.`);
}

async function conferir() {
  validarData(inicio);
  await db.tx(async (q) => {
    const real = await finReal(q);
    if (real) {
      console.log(`O Financeiro já está ligado aos registros reais desde ${dataBR(real.inicio)}. Não há mais limpeza nem ligação a fazer.`);
      imprimirPendencias(await pendencias(q));
      throw PREVIA;
    }
    console.log(`CONFERÊNCIA: nada é gravado. Início escolhido: ${dataBR(inicio)}.`);
    const fontes = await resumoFontes(q);
    const antes = await contarTabelas(q, [...TABELAS_LANCAMENTOS, ...TABELAS_MANTIDAS]);
    const mao = await lancamentosAMao(q);
    imprimirLimpeza(antes, mao);
    if (mao.total) await limparLancamentosDeTeste(q);
    imprimirBancos(await contasBancarias(q, inicio));
    imprimirSemBanco(await pagamentosSemBanco(q, inicio));
    await ligarFinanceiroReal(q, inicio);
    imprimirResultado(await resultadoDaLigacao(q));
    const lista = await pendencias(q);
    imprimirPendencias(lista);
    const igual = JSON.stringify(fontes) === JSON.stringify(await resumoFontes(q));
    console.log(`\nCompras, pagamentos, reembolsos e documentos originais: ${igual ? 'conferidos, nada muda.' : 'ATENÇÃO: mudariam. Não continue e avise o suporte.'}`);
    console.log(lista.some((p) => p.erro) || !igual
      ? '\nResultado: ainda NÃO dá para ligar. Resolva o que está acima e confira de novo.'
      : `\nResultado: pronto para ${mao.total ? 'limpar e depois ' : ''}ligar.`);
    throw PREVIA;
  });
}

// Cópia de todas as tabelas do Financeiro, para guardar fora do banco. Arquivos binários vão em base64.
async function copia() {
  const tabelas = (await db.query(`select table_name as t from information_schema.tables
      where table_schema = 'public' and table_type = 'BASE TABLE' and table_name like 'fin\\_%' order by table_name`)).rows.map((r) => r.t);
  const saida = { gerada_em: new Date().toISOString(), tabelas: {} };
  for (const t of tabelas) {
    const linhas = (await db.query(`select * from ${t} order by 1`)).rows;
    saida.tabelas[t] = linhas.map((l) => Object.fromEntries(Object.entries(l).map(([k, v]) => [k, Buffer.isBuffer(v) || v instanceof Uint8Array ? { base64: Buffer.from(v).toString('base64') } : v])));
    console.error(`  ${t}: ${linhas.length}`);
  }
  process.stdout.write(JSON.stringify(saida));
}

async function limpar() {
  if (!confirmado) throw new Error('Rode pelo deploy/importacao/financeiro-real.sh, que faz o backup antes.');
  const r = await db.tx((q) => limparLancamentosDeTeste(q));
  console.log('Lançamentos de teste removidos:');
  for (const t of TABELAS_LANCAMENTOS) if (r.antes[t]) console.log(`  ${nome(t)}: ${r.antes[t]}`);
  console.log('Continuam (conferido que nada diminuiu):');
  for (const t of [...TABELAS_MANTIDAS, 'fin_cfg']) console.log(`  ${nome(t)}: ${r.depois[t]}`);
  console.log('Os saldos iniciais das contas bancárias foram lançados de novo. Confira-os em Financeiro › Caixa e bancos.');
}

async function ligar() {
  if (!confirmado) throw new Error('Rode pelo deploy/importacao/financeiro-real.sh, que faz o backup antes.');
  if (!datas[0]) throw new Error('Informe a data de início, por exemplo: ligar 2026-01-01');
  validarData(inicio);
  const r = await db.tx(async (q) => {
    const x = await ativarPreservando(q, inicio, { manterLancamentos: manter });
    return { ...x, resumo: await resultadoDaLigacao(q) };
  });
  console.log(`Financeiro ligado aos registros reais desde ${dataBR(inicio)}.`);
  imprimirResultado(r.resumo);
  console.log('\nCompras, pagamentos, reembolsos e documentos originais conferidos: nada mudou.');
}

try {
  if (modo === 'conferir') await conferir();
  else if (modo === 'copia') await copia();
  else if (modo === 'limpar') await limpar();
  else if (modo === 'ligar') await ligar();
  else throw new Error(`Etapa desconhecida: ${modo}. Use conferir, limpar ou ligar.`);
} catch (e) {
  if (e !== PREVIA) { console.error(`\nNada foi gravado. Motivo: ${e.message}`); process.exitCode = 1; }
} finally {
  await db.fechar();
}
