-- Inventário antigo (planilha de estoque + estoque do LAVA do sistema V9).
-- O código antigo de cada item (ex.: BAT_LIT, ITEM-000009) fica guardado para busca e conferência.
alter table estoque_itens add column codigo_antigo text not null default '';
create index estoque_codigo_antigo_idx on estoque_itens (lower(codigo_antigo)) where codigo_antigo <> '';

-- Registro de cada carga do inventário (uma por arquivo de origem): impede carga em dobro.
create table importacoes_inventario (
  sha256      text primary key,
  arquivo     text not null,
  aplicado_em timestamptz not null default now(),
  resumo      jsonb not null
);
alter table importacoes_inventario enable row level security;
create policy ver on importacoes_inventario for select to compras_app using (app_tem_area('adm'));
