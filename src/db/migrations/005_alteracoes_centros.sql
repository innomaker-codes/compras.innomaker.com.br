-- Alterações de centros de custo pedidas pelo Financeiro ficam pendentes até o ADM aprovar.
-- O ADM altera direto; o Financeiro pede, e a alteração só vale depois da aprovação.
create table centros_alteracoes (
  id              integer generated always as identity primary key,
  centro_id       integer references centros_custo (id),   -- vazio quando é um centro novo
  acao            text not null check (acao in ('CRIAR', 'ALTERAR', 'SITUACAO')),
  dados           jsonb not null,
  motivo          text not null default '',
  versao_centro   integer,                                   -- versão do centro quando o pedido foi feito
  estado          text not null default 'PENDENTE' check (estado in ('PENDENTE', 'APROVADA', 'RECUSADA', 'CANCELADA')),
  solicitante_id  integer not null references usuarios (id),
  decidido_por    integer references usuarios (id),
  decidido_em     timestamptz,
  motivo_decisao  text not null default '',
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  versao          integer not null default 1
);
create index centros_alteracoes_pendentes_idx on centros_alteracoes (estado, id);
-- Um centro tem no máximo um pedido de alteração pendente por vez.
create unique index centros_alteracoes_um_pendente_uk on centros_alteracoes (centro_id) where estado = 'PENDENTE' and centro_id is not null;
