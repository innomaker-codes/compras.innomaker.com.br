-- 18/12/2026: o site não fala mais da "planilha antiga". Os textos que as importações gravaram e que aparecem
-- nas telas passam a dizer o mesmo sem ela. A auditoria (o registro histórico) fica como foi gravada.
update estoque_movimentos set observacao = 'Inventário inicial' where observacao = 'Inventário inicial (planilha antiga)';
update estoque_itens set observacoes = replace(observacoes, 'Em manutenção na planilha antiga.', 'Estava em manutenção no inventário inicial.')
 where observacoes like '%Em manutenção na planilha antiga.%';
update rh_creditos set categoria = 'Crédito avulso' where categoria = 'Planilha antiga';
