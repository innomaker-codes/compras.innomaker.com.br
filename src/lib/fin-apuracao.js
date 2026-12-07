import { cent } from './financeiro.js';
const SEM_FILTROS = { area_id: null, projeto_id: null, dimensao: null, dimensao_valor: null };

function sqlFiltros(f, valores) {
  let w = '';
  if (f.area_id) { valores.push(f.area_id); w += ` and l.area_id = $${valores.length}`; }
  if (f.projeto_id) { valores.push(f.projeto_id); w += ` and l.projeto_id = $${valores.length}`; }
  if (f.dimensao && f.dimensao_valor) {
    valores.push(f.dimensao.codigo, f.dimensao_valor);
    w += ` and l.dimensoes ->> $${valores.length - 1} = $${valores.length}`;
  }
  return w;
}

// Movimentos do razão no período, agrupados por coluna e conta: Map coluna → Map conta → { d, c } (centavos).
// chaveSql pode usar $3 (chaveParam), que entra antes dos filtros. No regime de caixa, l.titulo_id,
// l.lancamento_id e l.historico identificam a origem de cada valor (título baixado ou lançamento avulso).
export async function movimentos(db, { de, ate, chaveSql = "''", chaveParam = null, filtros = SEM_FILTROS, regime = 'competencia' }) {
  const valores = [de, ate];
  if (chaveParam != null) valores.push(chaveParam);
  const w = sqlFiltros(filtros, valores);
  const fonteCaixa = `with eventos as (
    select 'b' || bi.id as evento, b.data, bi.titulo_id, round(bi.principal * 100) as centavos
      from fin_baixa_itens bi join fin_baixas b on b.id = bi.baixa_id where bi.titulo_id is not null
    union all
    select 'e' || h.id || ':' || bi.id, h.data, bi.titulo_id, -round(bi.principal * 100)
      from fin_lancamentos h join fin_baixas b on h.origem = 'fin_baixas' and h.origem_id = b.id
      join fin_baixa_itens bi on bi.baixa_id = b.id where h.estorno_de is not null and bi.titulo_id is not null
    union all
    select 'a' || a.id, b.data, a.titulo_id, round(a.valor * 100)
      from fin_alocacoes a join fin_baixa_itens bi on bi.id = a.baixa_item_id join fin_baixas b on b.id = bi.baixa_id
      where a.estornada_em is null and b.estornada_em is null
  ), rateadas as (
    select e.*, t.conta_id, r.area_id, r.projeto_id, r.dimensoes,
      floor(abs(e.centavos) * r.valor / t.valor) as parcela,
      row_number() over (partition by e.evento order by r.id desc) as ultima
    from eventos e join fin_titulos t on t.id = e.titulo_id join fin_titulo_rateios r on r.titulo_id = t.id
  ), valores as (
    select *, sign(centavos) * (parcela + case when ultima = 1 then abs(centavos) - sum(parcela) over (partition by evento) else 0 end) / 100 as valor
      from rateadas
  ), caixa as (
    select v.data, v.conta_id, v.area_id, v.projeto_id, v.dimensoes,
      case when k.natureza = 'D' then v.valor else 0 end as debito,
      case when k.natureza = 'C' then v.valor else 0 end as credito,
      v.titulo_id, null::integer as lancamento_id, ''::text as historico
      from valores v join fin_contas k on k.id = v.conta_id
    union all
    select h.data, l.conta_id, l.area_id, l.projeto_id, l.dimensoes, l.debito, l.credito, null::integer, h.id, h.historico
      from fin_lancamento_linhas l join fin_lancamentos h on h.id = l.lancamento_id
      join fin_contas k on k.id = l.conta_id
      where h.origem = 'fin_movimentos' or h.origem = 'fin_baixas' and k.tipo = 'FINANCEIRA'
  )`;
  const rows = (await db.query(`${regime === 'caixa' ? fonteCaixa : ''} select ${chaveSql} as col, k.codigo, sum(l.debito) as d, sum(l.credito) as c
    ${regime === 'caixa' ? `from caixa l join fin_contas k on k.id = l.conta_id cross join lateral (select l.data) h` : `
      from fin_lancamento_linhas l join fin_lancamentos h on h.id = l.lancamento_id join fin_contas k on k.id = l.conta_id
    `}
     where h.data between $1 and $2${w}
       ${regime === 'caixa' ? 'and not exists (select 1 from fin_contas_bancarias banco where banco.conta_contabil_id = l.conta_id)' : ''}
     group by 1, 2`, valores)).rows;
  const out = new Map();
  for (const r of rows) {
    const col = r.col ?? '';
    if (!out.has(col)) out.set(col, new Map());
    out.get(col).set(r.codigo, { d: cent(r.d), c: cent(r.c) });
  }
  return out;
}
