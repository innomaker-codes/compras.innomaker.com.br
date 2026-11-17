-- Cotação da lista de materiais do projeto: o Gerente (ou Diretor) pede, Suprimentos cota cada
-- material (preço, frete, fornecedor, link e prazo) e devolve. Pode ser pedida várias vezes; só um
-- pedido aberto por projeto de cada vez. É só assim que Suprimentos vê a lista de um projeto.
create table cotacoes_lista (
  id             integer generated always as identity primary key,
  centro_id      integer not null references centros_custo (id),
  lista          text not null check (lista in ('PREVISTA', 'NAO_PREVISTA', 'TODAS')),
  estado         text not null default 'ABERTA' check (estado in ('ABERTA', 'CONCLUIDA', 'CANCELADA')),
  observacoes    text not null default '',
  solicitado_por integer not null references usuarios (id),
  solicitado_em  timestamptz not null default now(),
  concluido_por  integer references usuarios (id),
  concluido_em   timestamptz,
  atualizado_em  timestamptz not null default now(),
  versao         integer not null default 1
);
create unique index cotacoes_lista_aberta_uk on cotacoes_lista (centro_id) where estado = 'ABERTA';

create table cotacao_lista_itens (
  id               integer generated always as identity primary key,
  cotacao_lista_id integer not null references cotacoes_lista (id),
  material_id      integer not null references materiais (id),
  unitario         numeric(14, 2) not null default 0 check (unitario >= 0),
  frete            numeric(14, 2) not null default 0 check (frete >= 0),
  fornecedor       text not null default '',
  link             text not null default '',
  prazo_dias       integer check (prazo_dias is null or prazo_dias between 0 and 365),
  observacao       text not null default '',
  atualizado_por   integer references usuarios (id),
  atualizado_em    timestamptz not null default now(),
  unique (cotacao_lista_id, material_id)
);

alter table cotacoes_lista enable row level security;
alter table cotacao_lista_itens enable row level security;
create policy ler on cotacoes_lista for select to compras_app using (app_logado());
-- Pede e cancela: Gerente/Diretor do projeto (ou ADM). Conclui: Suprimentos.
create policy gravar on cotacoes_lista for all to compras_app
  using (app_tem_area('suprimentos') or exists (select 1 from centros_custo c where c.id = centro_id and app_usuario() in (c.gerente_id, c.diretor_id)))
  with check (app_tem_area('suprimentos') or exists (select 1 from centros_custo c where c.id = centro_id and app_usuario() in (c.gerente_id, c.diretor_id)));
create policy ler on cotacao_lista_itens for select to compras_app using (app_logado());
create policy gravar on cotacao_lista_itens for all to compras_app
  using (app_tem_area('suprimentos')) with check (app_tem_area('suprimentos'));
