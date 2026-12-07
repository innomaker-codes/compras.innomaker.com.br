// Financeiro ERP, fase 2A (docs/financeiro-erp.md): regras de lançamento no razão em partidas dobradas.
// O usuário vê títulos, baixas e saldos; por baixo, todo evento vira um lançamento imutável que fecha
// (débito = crédito, conferido também pelo banco) e tem chave de idempotência única.
// Baixa, movimento de caixa e lançamento nascem juntos, na mesma transação.
import { erro, hojeISO } from './http.js';
import { conferirBloqueio } from './fin-base.js';

// ---------------- Dinheiro em centavos (nunca float acumulado) ----------------
export const cent = (v) => Math.round(Number(v || 0) * 100);
export const reais = (c) => (c / 100).toFixed(2);

// ---------------- Status calculado do título ----------------
// Liquidado = principal das baixas não estornadas + alocações de adiantamento não estornadas.
export const LIQUIDADO_SQL = (t = 't') => `(coalesce((select sum(bi.principal) from fin_baixa_itens bi join fin_baixas b on b.id = bi.baixa_id
    where bi.titulo_id = ${t}.id and b.estornada_em is null), 0)
  + coalesce((select sum(a.valor) from fin_alocacoes a where a.titulo_id = ${t}.id and a.estornada_em is null), 0))`;
export const STATUS_SQL = (t = 't') => `(case
    when ${t}.cancelado_em is not null then 'CANCELADO'
    when ${t}.previsto then 'PREVISTO'
    when ${LIQUIDADO_SQL(t)} > ${t}.valor + 0.01 then 'EXCEDENTE'
    when ${LIQUIDADO_SQL(t)} >= ${t}.valor - 0.01 then 'LIQUIDADO'
    when ${t}.vencimento < '${hojeISO()}'::date then 'VENCIDO'
    when ${LIQUIDADO_SQL(t)} > 0 then 'PARCIAL'
    else 'EM_ABERTO' end)`;

// ---------------- Contas do plano usadas pelas regras ----------------
export async function contaPorCodigo(q, codigo) {
  const c = (await q.query('select * from fin_contas where codigo = $1', [codigo])).rows[0];
  if (!c) throw erro(500, `Conta ${codigo} não existe no plano de contas.`);
  return c;
}

export async function contaAnalitica(q, contaId, tipos = null) {
  const c = (await q.query('select * from fin_contas where id = $1', [contaId])).rows[0];
  if (!c) throw erro(400, 'Conta do plano não encontrada.');
  if (!c.ativo) throw erro(400, `${c.codigo} ${c.nome} está fora do plano de contas: escolha outra categoria (ou reclassifique o título).`);
  if (!c.analitica) throw erro(400, `${c.codigo} ${c.nome} é um grupo: escolha uma conta analítica dentro dele.`);
  if (tipos && !tipos.includes(c.tipo)) throw erro(400, `${c.codigo} ${c.nome} não serve aqui.`);
  if ((await q.query('select 1 from fin_contas_bancarias where conta_contabil_id = $1', [c.id])).rows[0]) {
    throw erro(400, `${c.codigo} ${c.nome} é uma conta bancária: use transferência ou baixa.`);
  }
  return c;
}

// ---------------- Razão ----------------
// linhas: [{ conta_id, debito?, credito? (em centavos), area_id, projeto_id, conta_bancaria_id, fornecedor_id, cliente_id, colaborador_id }]
// Idempotente: a mesma chave devolve o lançamento que já existe.
export async function lancar(q, user, { data, evento, origem, origemId = null, chave, historico = '', linhas, estornoDe = null }) {
  const existe = (await q.query('select id from fin_lancamentos where chave = $1', [chave])).rows[0];
  if (existe) return existe.id;
  await conferirBloqueio(q, user, data);
  const uteis = linhas.filter((l) => (l.debito || 0) > 0 || (l.credito || 0) > 0);
  const d = uteis.reduce((s, l) => s + (l.debito || 0), 0);
  const c = uteis.reduce((s, l) => s + (l.credito || 0), 0);
  if (d !== c || uteis.length < 2) throw erro(500, `Lançamento "${evento}" não fecha: débito ${reais(d)} ≠ crédito ${reais(c)}.`);
  const l = (await q.query(
    `insert into fin_lancamentos (data, evento, origem, origem_id, chave, estorno_de, historico, criado_por)
     values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
    [data, evento, origem, origemId, chave, estornoDe, historico, user?.id || null],
  )).rows[0];
  for (const x of uteis) {
    await q.query(
      `insert into fin_lancamento_linhas (lancamento_id, conta_id, debito, credito, area_id, projeto_id, conta_bancaria_id, fornecedor_id, cliente_id, colaborador_id, dimensoes)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [l.id, x.conta_id, reais(x.debito || 0), reais(x.credito || 0), x.area_id || null, x.projeto_id || null,
        x.conta_bancaria_id || null, x.fornecedor_id || null, x.cliente_id || null, x.colaborador_id || null, JSON.stringify(x.dimensoes || {})],
    );
  }
  return l.id;
}

// Estorno: as mesmas linhas, invertidas, ligadas ao original. Nada é apagado.
export async function estornarLancamento(q, user, chaveOriginal, { data, historico }) {
  const o = (await q.query('select * from fin_lancamentos where chave = $1', [chaveOriginal])).rows[0];
  if (!o) return null;
  const linhas = (await q.query('select * from fin_lancamento_linhas where lancamento_id = $1', [o.id])).rows;
  return lancar(q, user, {
    data: data || hojeISO(), evento: 'ESTORNO', origem: o.origem, origemId: o.origem_id, chave: `estorno:${chaveOriginal}`, estornoDe: o.id,
    historico: historico || `Estorno: ${o.historico}`,
    linhas: linhas.map((x) => ({ ...x, debito: cent(x.credito), credito: cent(x.debito) })),
  });
}

// ---------------- Títulos ----------------
// Passivo (PAGAR) ou ativo (RECEBER) do título, conforme o favorecido.
export async function contaDoFavorecido(q, t) {
  if (t.tipo === 'RECEBER') return contaPorCodigo(q, '1.2.01');
  return contaPorCodigo(q, t.colaborador_id ? '2.2.01' : '2.1.01');
}
export const favorecido = (t) => ({ fornecedor_id: t.fornecedor_id, cliente_id: t.cliente_id, colaborador_id: t.colaborador_id });

// Lançamento por competência: PAGAR = D despesa (rateio) / C fornecedores; RECEBER = D clientes / C receita (rateio).
// A reclassificação estorna o vigente e lança de novo com outra chave (titulo:ID:rN).
export async function lancarTitulo(q, user, t, chave = `titulo:${t.id}`) {
  const rateios = (await q.query('select * from fin_titulo_rateios where titulo_id = $1 order by id', [t.id])).rows;
  const contra = await contaDoFavorecido(q, t);
  const total = cent(t.valor);
  const resultado = rateios.map((r) => ({ conta_id: t.conta_id, area_id: r.area_id, projeto_id: r.projeto_id, dimensoes: r.dimensoes, v: cent(r.valor) }));
  const pagar = t.tipo === 'PAGAR';
  return lancar(q, user, {
    data: t.competencia, evento: pagar ? 'TITULO_PAGAR' : 'TITULO_RECEBER', origem: 'fin_titulos', origemId: t.id, chave,
    historico: `${t.codigo} ${t.descricao}`,
    linhas: [
      ...resultado.map((r) => (pagar ? { ...r, debito: r.v } : { ...r, credito: r.v })),
      { conta_id: contra.id, ...favorecido(t), ...(pagar ? { credito: total } : { debito: total }) },
    ],
  });
}

// Chave do lançamento por competência vigente do título (o último que não foi estornado).
export async function chaveTitulo(q, tituloId) {
  return (await q.query(`select h.chave from fin_lancamentos h
    where h.origem = 'fin_titulos' and h.origem_id = $1 and h.evento in ('TITULO_PAGAR', 'TITULO_RECEBER')
      and not exists (select 1 from fin_lancamentos e where e.estorno_de = h.id)
    order by h.id desc limit 1`, [tituloId])).rows[0]?.chave || `titulo:${tituloId}`;
}

// Divide um valor em centavos em partes proporcionais aos pesos; a última leva a sobra do arredondamento.
export function dividir(totalCent, pesos) {
  const soma = pesos.reduce((s, p) => s + p, 0);
  let usado = 0;
  return pesos.map((p, i) => {
    if (i === pesos.length - 1) return totalCent - usado;
    const v = Math.round((totalCent * p) / soma);
    usado += v;
    return v;
  });
}

// Saldo em aberto do título (centavos).
export async function saldoTitulo(q, tituloId) {
  const r = (await q.query(`select t.valor, ${LIQUIDADO_SQL('t')} as liquidado from fin_titulos t where t.id = $1`, [tituloId])).rows[0];
  return cent(r.valor) - cent(r.liquidado);
}

// Saldo disponível de um adiantamento (centavos).
export async function saldoAdiantamento(q, baixaItemId) {
  const r = (await q.query(
    `select bi.principal, coalesce((select sum(a.valor) from fin_alocacoes a where a.baixa_item_id = bi.id and a.estornada_em is null), 0) as usado
       from fin_baixa_itens bi where bi.id = $1`, [baixaItemId],
  )).rows[0];
  return r ? cent(r.principal) - cent(r.usado) : 0;
}

// ---------------- Códigos ----------------
export async function codificar(q, tabela, id, prefixo) {
  const codigo = `${prefixo}-${String(id).padStart(5, '0')}`;
  await q.query(`update ${tabela} set codigo = $2 where id = $1`, [id, codigo]);
  return codigo;
}

// Próxima data mensal: dia fixo, ajustado ao fim do mês (31 → 30/28).
export function somarMeses(iso, meses, dia) {
  const [a, m] = iso.split('-').map(Number);
  const alvo = new Date(Date.UTC(a, m - 1 + meses, 1));
  const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  alvo.setUTCDate(Math.min(dia, ultimo));
  return alvo.toISOString().slice(0, 10);
}
