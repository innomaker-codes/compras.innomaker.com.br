-- Canais de compra voltam (decisão de 12/11/2026), cadastrados na própria tela de Fornecedores.
-- O fornecedor mantém o campo "site"; cada canal diz onde ele vende (loja própria, Mercado Livre, WhatsApp…).
create table fornecedor_canais (
  id             integer generated always as identity primary key,
  fornecedor_id  integer not null references fornecedores (id),
  canal          text not null,
  vendedor       text not null default '',
  url            text not null default '',
  ativo          boolean not null default true,
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  versao         integer not null default 1
);
create unique index fornecedor_canais_uk on fornecedor_canais (fornecedor_id, lower(canal), lower(vendedor));

-- A proposta de cotação pode indicar por qual canal do fornecedor a compra será feita.
alter table cotacoes add column canal_id integer references fornecedor_canais (id);
