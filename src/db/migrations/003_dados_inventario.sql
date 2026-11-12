-- Campos do inventário de referência. Os registros existentes são preservados.
alter table estoque_itens add column referencia text not null default '';
alter table estoque_itens add column responsavel text not null default '';
alter table estoque_itens add column manual text not null default '';
