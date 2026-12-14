alter table rh_pedidos add column origem_legada text;
alter table rh_pedidos add column tipo_legado text;
alter table rh_pedidos add column comprovante_url text;
alter table rh_pedidos add column horas_debito numeric(6,2) check (horas_debito >= 0);
create unique index rh_pedidos_origem_legada on rh_pedidos(origem_legada) where origem_legada is not null;
