alter table rh_pedidos add column observacao text not null default '';
alter table rh_pedidos add column periodos jsonb not null default '[]';
alter table rh_pedidos add constraint rh_pedidos_periodos_array check (jsonb_typeof(periodos)='array' and jsonb_array_length(periodos)<=31);
-- O comprovante enviado pelo RH também pode ser consultado pelo beneficiário do pedido.
create policy ver_pedido_proprio on documentos for select to compras_app using (
  entidade='rh_pedido' and exists(select 1 from rh_pedidos p where p.id=documentos.entidade_id and p.usuario_id=app_usuario())
);
