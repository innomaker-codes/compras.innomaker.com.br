// Ativação sem limpeza: as fontes continuam intactas e os espelhos usam as chaves da origem.
import { finReal, ligarFinanceiroReal, pendencias } from './fin-real.js';

export async function inicioDoHistorico(q) {
  return (await q.query(`select coalesce(min(data), current_date)::text as inicio from (
    select coalesce(data_compra, criado_em::date) as data from compras
    union all select data from pagamentos where data is not null
    union all select data from reembolso_despesas
    union all select criado_em::date from reembolsos
  ) datas`)).rows[0].inicio;
}

export async function resumoFontes(q) {
  const resumo = {};
  for (const tabela of ['compras', 'pagamentos', 'reembolsos', 'reembolso_despesas', 'documentos']) {
    resumo[tabela] = (await q.query(`select count(*)::int as registros,
      md5(coalesce(string_agg(row_to_json(t)::text, '' order by id), '')) as assinatura from ${tabela} t`)).rows[0];
  }
  return resumo;
}

// Chamar dentro de uma transação. Qualquer erro deve causar rollback, inclusive pendências de sincronização.
export async function ativarPreservando(q, inicio, { manterLancamentos = false } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(inicio || '') || Number.isNaN(Date.parse(`${inicio}T00:00:00Z`))
      || new Date(`${inicio}T00:00:00Z`).toISOString().slice(0, 10) !== inicio) throw new Error('Informe uma data de início válida (AAAA-MM-DD).');
  // Bloqueia gravações nas fontes durante a conferência, sem alterar os registros.
  await q.query('lock table compras, pagamentos, reembolsos, reembolso_despesas, documentos in share row exclusive mode');
  await q.query('lock table fin_real in exclusive mode');
  if (await finReal(q)) throw new Error('A integração já está ativa. Não é necessário importar novamente.');
  const antes = await resumoFontes(q);
  const existentes = (await q.query('select count(*)::int as n from fin_titulos')).rows[0].n;
  if (existentes && !manterLancamentos) throw new Error(`Há ${existentes} títulos no módulo novo. Confira se são reais ou de teste antes de ativar. Nenhum registro foi apagado. Use --manter-lancamentos somente após revisar possíveis duplicidades manuais.`);
  const resultado = await ligarFinanceiroReal(q, inicio);
  const lista = await pendencias(q);
  if (lista.length) throw new Error(`Ativação não concluída; nada será confirmado. Pendências: ${lista.map((p) => `${p.entidade} ${p.registro_id}: ${p.erro || 'aguardando'}`).join('; ')}`);
  const depois = await resumoFontes(q);
  if (JSON.stringify(antes) !== JSON.stringify(depois)) throw new Error('A conferência das fontes divergiu. A transação deve ser desfeita.');
  return { inicio, existentes, fontes: depois, ...resultado };
}
