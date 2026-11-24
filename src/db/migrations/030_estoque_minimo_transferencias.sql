-- 1) Estoque mínimo: ao chegar nele (por uma baixa), Estoque e Suprimentos são avisados para repor.
alter table estoque_itens add column estoque_minimo numeric(14, 3) check (estoque_minimo is null or estoque_minimo >= 0);

-- 2) Transferência entre locais, com histórico (antes era só a edição do item).
create table estoque_transferencias (
  id            integer generated always as identity primary key,
  item_id       integer not null references estoque_itens (id),
  de_local_id   integer references locais (id),
  para_local_id integer not null references locais (id),
  motivo        text not null default '',
  usuario_id    integer references usuarios (id),
  criado_em     timestamptz not null default now()
);
create index estoque_transferencias_item on estoque_transferencias (item_id, id);

alter table estoque_transferencias enable row level security;
create policy ler on estoque_transferencias for select to compras_app using (app_logado());
create policy incluir on estoque_transferencias for insert to compras_app with check (app_tem_area('estoque', 'suprimentos'));
