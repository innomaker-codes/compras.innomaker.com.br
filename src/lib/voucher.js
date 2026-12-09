// Voucher por projeto: saldo inicial + créditos mensais acumulados (cada mês usa a vigência daquele
// mês) − custos do projeto desde o início do voucher. Uma conta só, usada pela tela de Vouchers
// (ADM/Financeiro) e pelo Dashboard de Serviços.
import { CUSTOS_SQL } from './regras.js';

// Projeto com voucher não tem lista de materiais: as compras são feitas direto por solicitação.
export const temVoucher = async (q, centroId) => (await q.query('select 1 from vouchers where centro_id = $1', [centroId])).rows.length > 0;
export const TEM_VOUCHER_SQL = (col) => `exists (select 1 from vouchers vv where vv.centro_id = ${col})`;

const r2 = (v) => Math.round(Number(v || 0) * 100) / 100;

// Um registro por projeto (com ou sem voucher). centroIds: limita a esses projetos.
export async function vouchersDosProjetos(db, centroIds = null) {
  const r = await db.query(`
    with custos as (${CUSTOS_SQL}),
    meses as (
      select v.centro_id, generate_series(date_trunc('month', v.inicio), date_trunc('month', now()), interval '1 month')::date as mes
        from vouchers v
    ),
    creditos as (
      select m.centro_id, sum(coalesce((select vg.credito_mensal from voucher_vigencias vg
                where vg.centro_id = m.centro_id and vg.inicio <= m.mes order by vg.inicio desc limit 1), 0)) as credito
        from meses m group by 1
    )
    select c.id as centro_id, c.codigo, c.nome, c.tipo, c.ativo, v.saldo_inicial, v.inicio, v.versao,
           coalesce(cr.credito, 0) as creditos,
           (select coalesce(sum(valor), 0) from custos where custos.centro_id = c.id and (v.inicio is null or custos.data is null or custos.data >= v.inicio)) as gasto,
           (select vg.credito_mensal from voucher_vigencias vg where vg.centro_id = c.id and vg.inicio <= current_date order by vg.inicio desc limit 1) as credito_atual,
           (select json_agg(json_build_object('inicio', vg.inicio, 'credito_mensal', vg.credito_mensal) order by vg.inicio)
              from voucher_vigencias vg where vg.centro_id = c.id) as vigencias
      from centros_custo c left join vouchers v on v.centro_id = c.id left join creditos cr on cr.centro_id = c.id
     where c.tipo in ('PROJETO', 'AREA') and ($1::int[] is null or c.id = any($1::int[]))
     order by c.ativo desc, c.codigo`, [centroIds]);
  return r.rows.map((x) => ({
    ...x,
    disponivel: x.inicio == null ? null : r2(Number(x.saldo_inicial) + Number(x.creditos)),
    saldo: x.inicio == null ? null : r2(Number(x.saldo_inicial) + Number(x.creditos) - Number(x.gasto)),
  }));
}

// Resumo curto para o cartão do Dashboard (null = projeto sem voucher).
export const voucherCurto = (v) => (v?.inicio == null ? null : {
  disponivel: v.disponivel, gasto: r2(v.gasto), saldo: v.saldo, credito_atual: r2(v.credito_atual),
});

const mesSeguinte = (mes, n) => {
  const [a, m] = mes.split('-').map(Number);
  const d = new Date(Date.UTC(a, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

// Previsão pelo ritmo dos últimos 3 meses fechados (o mês atual ainda está correndo).
export function preverVoucher(saldo, creditoAtual, meses) {
  const fechados = meses.slice(0, -1).slice(-3);
  if (saldo < -0.009) return { tipo: 'NEGATIVO' };
  if (!fechados.length) return { tipo: 'SEM_HISTORICO' };
  const media = r2(fechados.reduce((s, m) => s + m.gasto, 0) / fechados.length);
  const liquido = media - Number(creditoAtual || 0);
  if (liquido <= 0.009) return { tipo: 'COBRE', media, base: fechados.length };
  const n = Math.floor(saldo / liquido);
  const atual = meses[meses.length - 1].mes;
  return { tipo: 'ACABA', media, base: fechados.length, meses: n, mes: mesSeguinte(atual, n) };
}

// Voucher completo de um projeto: totais, série mês a mês (crédito e gasto) e previsão.
export async function voucherDoProjeto(db, centroId) {
  const [v] = await vouchersDosProjetos(db, [centroId]);
  if (!v || v.inicio == null) return null;
  // Gasto do mês pela data do custo. O mês atual leva também o que tiver data adiante, e o que não
  // tem data (histórico importado) entra à parte, como ponto de partida: assim a soma fecha com o total.
  const r = await db.query(`
    with custos as (${CUSTOS_SQL}),
    v as (select * from vouchers where centro_id = $1),
    meses as (select generate_series(date_trunc('month', v.inicio), date_trunc('month', now()), interval '1 month')::date as mes from v)
    select to_char(m.mes, 'YYYY-MM') as mes,
           coalesce((select vg.credito_mensal from voucher_vigencias vg where vg.centro_id = $1 and vg.inicio <= m.mes order by vg.inicio desc limit 1), 0) as credito,
           (select coalesce(sum(c.valor), 0) from custos c, v
             where c.centro_id = $1 and c.data >= greatest(m.mes, v.inicio)
               and (m.mes = date_trunc('month', now())::date or c.data < m.mes + interval '1 month')) as gasto
      from meses m order by m.mes`, [centroId]);
  const semData = (await db.query(`with custos as (${CUSTOS_SQL}) select coalesce(sum(valor), 0) as v from custos where centro_id = $1 and data is null`, [centroId])).rows[0].v;
  const meses = r.rows.map((m) => ({ mes: m.mes, credito: r2(m.credito), gasto: r2(m.gasto) }));
  return {
    inicio: v.inicio, saldo_inicial: r2(v.saldo_inicial), credito_atual: r2(v.credito_atual),
    creditos: r2(v.creditos), disponivel: v.disponivel, gasto: r2(v.gasto), saldo: v.saldo,
    gasto_sem_data: r2(semData), meses, previsao: preverVoucher(v.saldo, v.credito_atual, meses),
  };
}
