-- Formulário de reembolso igual ao da Central de Suprimentos: departamento, vários favorecidos e
-- centros de custo num envio só (cada favorecido + centro vira um reembolso, ligados pelo lote) e
-- dados bancários de cada pessoa (mostrados mascarados; completos só para o Financeiro e o ADM).
alter table reembolsos add column departamento text not null default '';
alter table reembolsos add column lote text;
create index reembolsos_lote_idx on reembolsos (lote) where lote is not null;

create table dados_bancarios (
  usuario_id     integer primary key references usuarios (id),
  banco          text not null default '',
  pix            text not null default '',
  atualizado_em  timestamptz not null default now(),
  atualizado_por integer references usuarios (id)
);

alter table dados_bancarios enable row level security;
create policy ler on dados_bancarios for select to compras_app using (app_logado());
create policy incluir on dados_bancarios for insert to compras_app
  with check (usuario_id = app_usuario() or app_tem_area('financeiro', 'adm'));
create policy alterar on dados_bancarios for update to compras_app
  using (usuario_id = app_usuario() or app_tem_area('financeiro', 'adm'))
  with check (usuario_id = app_usuario() or app_tem_area('financeiro', 'adm'));
grant select, insert, update on dados_bancarios to compras_app;

insert into configuracoes (chave, valor)
values ('departamentos', '["Administrativo", "Diretoria", "Engenharia", "Marketing", "Operações", "Suprimentos"]')
on conflict (chave) do nothing;
