-- Teto de gastos por projeto: definido pelo ADM ou pelo Diretor do projeto. Não bloqueia nada:
-- quando o realizado passa do teto, Gerente, Diretor e ADM recebem um alerta (uma vez; se o
-- realizado voltar para baixo do teto, ou o teto mudar, o alerta pode disparar de novo).
create table tetos_gastos (
  centro_id     integer primary key references centros_custo (id),
  valor         numeric(14, 2) not null check (valor > 0),
  avisado       boolean not null default false,
  definido_por  integer references usuarios (id),
  atualizado_em timestamptz not null default now(),
  versao        integer not null default 1
);

alter table tetos_gastos enable row level security;
create policy ler on tetos_gastos for select to compras_app using (app_logado());
-- Definir ou tirar o teto: ADM ou Diretor do projeto.
create policy incluir on tetos_gastos for insert to compras_app with check (
  app_tem_area('adm') or exists (select 1 from centros_custo c where c.id = centro_id and c.diretor_id = app_usuario()));
create policy apagar on tetos_gastos for delete to compras_app using (
  app_tem_area('adm') or exists (select 1 from centros_custo c where c.id = centro_id and c.diretor_id = app_usuario()));
-- Atualizar: a marca "avisado" muda em qualquer gravação que lance gasto (compra, reembolso, estoque),
-- feita por quem for; o valor do teto só muda pela rota, que confere ADM ou Diretor.
create policy alterar on tetos_gastos for update to compras_app using (app_logado()) with check (app_logado());
