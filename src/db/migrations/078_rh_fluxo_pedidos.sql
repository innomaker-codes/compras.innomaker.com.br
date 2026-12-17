alter table rh_pedidos add column solicitante_rh boolean not null default false;
alter table rh_pedidos add column rh_aprovador_id integer references usuarios(id);
alter table rh_pedidos add column calendario_usuarios integer[] not null default '{}';
alter table rh_pedidos add column calendario_em timestamptz;
create index rh_pedidos_calendarios on rh_pedidos using gin(calendario_usuarios);
-- O histórico aprovado já pertence aos calendários do solicitante e das chefias registradas.
update rh_pedidos set calendario_usuarios=array(select distinct x from unnest(array[usuario_id,gestor_id,case when tipo='FERIAS' then diretor_id else null end]) x where x is not null)
where estado='APROVADO' and tipo in ('FERIAS','FOLGA');
