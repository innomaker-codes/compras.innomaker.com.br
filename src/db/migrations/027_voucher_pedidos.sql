-- Alteração de voucher: o Financeiro pede, o ADM aprova (como nos centros de custo). O ADM altera direto.
-- acao VOUCHER = criar ou alterar o voucher (saldo inicial, início e, ao criar, o crédito mensal);
-- acao VIGENCIA = novo crédito mensal a partir de um mês.
create table vouchers_alteracoes (
  id              integer generated always as identity primary key,
  centro_id       integer not null references centros_custo (id),
  acao            text not null check (acao in ('VOUCHER', 'VIGENCIA')),
  dados           jsonb not null,
  motivo          text not null default '',
  versao_voucher  integer,
  solicitante_id  integer references usuarios (id),
  estado          text not null default 'PENDENTE' check (estado in ('PENDENTE', 'APROVADA', 'RECUSADA', 'CANCELADA')),
  decidido_por    integer references usuarios (id),
  decidido_em     timestamptz,
  motivo_decisao  text not null default '',
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  versao          integer not null default 1
);
create unique index vouchers_alteracoes_um_pendente_uk on vouchers_alteracoes (centro_id) where estado = 'PENDENTE';

alter table vouchers_alteracoes enable row level security;
create policy ler on vouchers_alteracoes for select to compras_app using (app_logado());
create policy incluir on vouchers_alteracoes for insert to compras_app with check (app_tem_area('financeiro'));
-- Decide o ADM; quem pediu (Financeiro) pode cancelar.
create policy alterar on vouchers_alteracoes for update to compras_app
  using (app_tem_area('financeiro')) with check (app_tem_area('financeiro'));
