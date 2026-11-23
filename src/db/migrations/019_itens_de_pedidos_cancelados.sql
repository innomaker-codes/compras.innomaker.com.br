-- Pedidos cancelados com itens ainda abertos (vindos da planilha antiga): os itens ficavam nas
-- filas de aprovação e de cotação. Aqui eles são cancelados, com o registro no histórico de cada um.
-- Itens com compra ativa ficam como estão (a compra é tratada em Acompanhamento).
create temp table itens_cancelar on commit drop as
select i.id, i.estado, i.nome, p.codigo
  from pedido_itens i join pedidos p on p.id = i.pedido_id
 where p.cancelado and i.estado not in ('RECUSADO', 'CANCELADO')
   and not exists (select 1 from compras co where co.item_id = i.id and co.situacao <> 'CANCELADO');

update pedido_itens i set estado = 'CANCELADO', atualizado_em = now(), versao = versao + 1
  from itens_cancelar x where x.id = i.id;

insert into decisoes (entidade, entidade_id, etapa, resultado, motivo)
select 'item', id, 'CANCELAMENTO', 'CANCELADO', 'O pedido já estava cancelado; o item saiu das filas de aprovação e cotação.'
  from itens_cancelar;

insert into auditoria (usuario_email, usuario_nome, entidade, entidade_id, rotulo, acao, motivo, antes, depois)
select 'sistema', 'Atualização do sistema', 'item', id::text, codigo || ' ' || nome, 'Item cancelado',
       'O pedido já estava cancelado.', jsonb_build_object('estado', estado), jsonb_build_object('estado', 'CANCELADO')
  from itens_cancelar;
