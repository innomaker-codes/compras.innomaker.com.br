-- Fechamentos confirmados pelo RH. Não criam contas nem alteram permissões.
create table rh_saldos_oficiais (
  id integer generated always as identity primary key,
  data date not null, virada date not null check(virada=data+1),
  matricula text not null, nome text not null,
  usuario_id integer references usuarios(id), saldo_min integer not null,
  origem text not null, criado_em timestamptz not null default now(),
  unique(data,matricula)
);
create index rh_saldos_oficiais_pessoa on rh_saldos_oficiais(usuario_id,data);
alter table rh_saldos_oficiais enable row level security;
create policy ler_saldo_oficial on rh_saldos_oficiais for select to compras_app using(app_logado());
create policy gravar_saldo_oficial on rh_saldos_oficiais for all to compras_app using(app_tem_area('rh')) with check(app_tem_area('rh'));
