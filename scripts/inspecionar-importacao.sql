-- Somente leitura: conferir o destino antes de importar dados históricos.
begin transaction read only;
select nome from schema_migrations order by nome;
select 'usuarios' as tabela, count(*) as registros from usuarios
union all select 'centros_custo', count(*) from centros_custo
union all select 'fornecedores', count(*) from fornecedores
union all select 'pedidos', count(*) from pedidos
union all select 'pedido_itens', count(*) from pedido_itens
union all select 'compras', count(*) from compras
union all select 'reembolsos', count(*) from reembolsos
union all select 'pagamentos', count(*) from pagamentos;
select id, tipo, numero, codigo, nome, ativo from centros_custo order by nome;
commit;
