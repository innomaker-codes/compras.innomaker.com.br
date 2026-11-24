-- 1) Substituto nas férias: durante o período, o substituto também aprova no lugar do titular (Gerente,
--    Gestor ou Diretor), em compras, listas previstas e reembolsos. Os dois recebem os avisos; a decisão
--    fica registrada como "substituto de". Quem cadastra: a própria pessoa ou o ADM.
create table delegacoes (
  id            integer generated always as identity primary key,
  usuario_id    integer not null references usuarios (id),
  substituto_id integer not null references usuarios (id),
  inicio        date not null,
  fim           date not null,
  motivo        text not null default '',
  ativo         boolean not null default true,
  criado_por    integer references usuarios (id),
  criado_em     timestamptz not null default now(),
  check (usuario_id <> substituto_id),
  check (fim >= inicio)
);
create index delegacoes_vigentes on delegacoes (usuario_id, substituto_id) where ativo;

alter table delegacoes enable row level security;
create policy ler on delegacoes for select to compras_app using (app_logado());
create policy incluir on delegacoes for insert to compras_app with check (app_tem_area('adm') or usuario_id = app_usuario());
create policy alterar on delegacoes for update to compras_app
  using (app_tem_area('adm') or usuario_id = app_usuario()) with check (app_tem_area('adm') or usuario_id = app_usuario());

-- uid pode aprovar pelo titular: é o próprio titular ou o substituto dele hoje.
create function pode_aprovar_por(titular integer, uid integer) returns boolean language sql stable as $$
  select titular is not null and uid is not null and (titular = uid or exists (
    select 1 from delegacoes d where d.ativo and d.usuario_id = titular and d.substituto_id = uid
       and current_date between d.inicio and d.fim))
$$;

-- 2) Alçada do Diretor na cotação: compras até este valor (R$) são aprovadas só pelo Gerente (ou Gestor).
--    0 = o Diretor aprova todas as cotações.
insert into configuracoes (chave, valor) values ('alcada_diretor_valor', '0') on conflict do nothing;
