-- Versões gerenciáveis e pedidos de ajuste com batidas complementares.
alter table rh_planilhas add column versao integer not null default 1;
alter table rh_planilhas add column atualizado_em timestamptz;
alter table rh_planilhas add column excluido_em timestamptz;
alter table rh_planilhas add column excluido_por integer references usuarios(id);
alter table rh_ajustes_ponto add column criado_por integer references usuarios(id);
update rh_ajustes_ponto set criado_por=usuario_id where criado_por is null;
alter table rh_ajustes_ponto add column itens jsonb not null default '[]';
alter table rh_ajustes_ponto add column erro_integracao text not null default '';
alter table rh_ajustes_ponto add column conferir_integracao boolean not null default false;
alter table rh_ajustes_ponto add column comprovacao_integracao jsonb;
alter table rh_ajustes_ponto add column avisos jsonb not null default '[]';
alter table centros_custo add column aprova_ponto_rh boolean not null default false;
-- Só identifica automaticamente um departamento RH quando o nome é inequívoco.
update centros_custo set aprova_ponto_rh=true where id=(select min(id) from centros_custo
  where ativo and departamento and lower(trim(nome)) in ('rh','recursos humanos','gestão de pessoas')
  having count(*)=1);
create unique index centros_unico_ponto_rh on centros_custo(aprova_ponto_rh) where aprova_ponto_rh;
create policy ver_comprovante_ponto_rh on documentos for select to compras_app using(
  entidade='rh_ajuste_ponto' and exists(select 1 from rh_ajustes_ponto a join centros_custo c on c.ativo and c.departamento and c.aprova_ponto_rh
    where a.id=documentos.entidade_id and a.usuario_id<>app_usuario() and coalesce(a.criado_por,a.usuario_id)<>app_usuario()
    and (app_usuario()=c.gerente_id or app_usuario()=c.diretor_id)));
