export async function conferirSC(db,pacote) {
  return db.tx(async q=>{
    await q.query('set transaction read only');
    const imported=(await q.query('select * from importacoes_sc where sha256=$1',[pacote.sha256])).rows[0];
    if(!imported)throw new Error('A fonte ainda não foi importada neste banco.');
    const src=pacote.colecoes;
    const expected={pedidos:src.orders.length,pedido_itens:src.orders.flatMap(o=>o.items).length,cotacoes:src.orders.flatMap(o=>o.items).flatMap(i=>i.quotes).length,compras:src.purchases.length,reembolsos:src.refunds.length,pagamentos:src.payments.length,recebimentos:src.receipts.filter(r=>!r.voided).length};
    const counts={};
    for(const [table,n] of Object.entries(expected)) {
      counts[table]=(await q.query(`select count(*)::int as n from ${table} where legado_id is not null`)).rows[0].n;
      if(counts[table]!==n)throw new Error(`Conferência falhou para ${table}: esperado ${n}, encontrado ${counts[table]}.`);
    }
    const sum=v=>Math.round(v.reduce((s,n)=>s+Number(n),0)*100);
    const totals={compras:sum(src.purchases.map(p=>p.amount)),reembolso_despesas:sum(src.refunds.map(r=>r.amount)),pagamentos:sum(src.payments.map(p=>p.amount))};
    for(const [table,expectedValue] of Object.entries(totals)) {
      const total=(await q.query(`select round(coalesce(sum(${table==='compras'?'valor_total':'valor'}),0)*100)::bigint as total from ${table} where legado_id is not null`)).rows[0].total;
      if(Number(total)!==expectedValue)throw new Error(`Conferência financeira falhou para ${table}.`);
    }
    const archive=(await q.query('select count(*)::int as n from importacao_registros_sc where origem=$1',[pacote.sha256])).rows[0].n;
    if(archive!==pacote.arquivoHistorico.length)throw new Error('Conferência do arquivo histórico falhou.');
    const inconsistencies=(await q.query(`select count(*)::int as n from compras c where c.pago_legado and c.legado_id is not null and not exists (select 1 from pagamentos p where p.compra_id=c.id and not p.anulado group by p.compra_id having sum(p.valor)>=c.valor_total-0.009)`)).rows[0].n;
    if(inconsistencies)throw new Error('Quitação legada sem cobertura no histórico de pagamentos.');
    return {conferido:true,sha256:pacote.sha256,registros:counts,totaisConferidosEmCentavos:totals,arquivoHistorico:archive,pendencias:imported.resumo.pendencias};
  });
}
