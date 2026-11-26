// Parte da compra que a Empresa paga (vai para Contas a pagar).
// O valor principal (valor_total menos as despesas à parte) é de quem consta em "Quem paga";
// cada despesa à parte (frete etc.) tem o seu próprio pagador.
// Compra da Empresa: tudo, menos as despesas pagas por funcionário.
// Compra paga por funcionário: só as despesas à parte que a Empresa paga.
export const valorEmpresaSql = (co = 'co') => `(case when ${co}.quem_paga = 'EMPRESA'
  then ${co}.valor_total - (select coalesce(sum(cd.valor), 0) from compra_despesas cd where cd.compra_id = ${co}.id and cd.quem_paga = 'FUNCIONARIO')
  else (select coalesce(sum(cd.valor), 0) from compra_despesas cd where cd.compra_id = ${co}.id and cd.quem_paga = 'EMPRESA') end)`;

// Soma das despesas à parte (o valor principal é valor_total menos isto).
export const valorDespesasSql = (co = 'co') => `(select coalesce(sum(cd.valor), 0) from compra_despesas cd where cd.compra_id = ${co}.id)`;
