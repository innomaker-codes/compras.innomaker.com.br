-- Histórico da carga: preserva inclusive campos do CSV sem equivalente na ficha atual.
create table rh_importacoes (
  digest text primary key,
  criado_em timestamptz not null default now(),
  resumo jsonb not null,
  origem jsonb not null
);
alter table rh_importacoes enable row level security;
create policy rh on rh_importacoes for all to compras_app
  using (app_tem_area('rh')) with check (app_tem_area('rh'));
