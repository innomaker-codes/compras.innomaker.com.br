-- 1) O Financeiro pede a nota fiscal e/ou o boleto de uma compra a Suprimentos. O pedido fica aberto até
--    os documentos pedidos estarem anexados à compra (quem anexa é avisado de quem pediu, e vice-versa).
create table solicitacoes_documento (
  id             integer generated always as identity primary key,
  compra_id      integer not null references compras (id),
  tipos          text[] not null check (tipos <@ array['NFE', 'BOLETO']::text[] and cardinality(tipos) > 0),
  observacao     text not null default '',
  solicitado_por integer references usuarios (id),
  solicitado_em  timestamptz not null default now(),
  atendido_em    timestamptz,
  atendido_por   integer references usuarios (id)
);
create index solicitacoes_documento_abertas on solicitacoes_documento (compra_id) where atendido_em is null;

alter table solicitacoes_documento enable row level security;
create policy ler on solicitacoes_documento for select to compras_app using (app_logado());
create policy incluir on solicitacoes_documento for insert to compras_app with check (app_tem_area('financeiro'));
-- Fecha o pedido quem anexa o documento (Suprimentos ou o próprio Financeiro).
create policy alterar on solicitacoes_documento for update to compras_app
  using (app_tem_area('financeiro', 'suprimentos')) with check (app_tem_area('financeiro', 'suprimentos'));

-- 2) Reaprovação de item já aprovado: Suprimentos trocou o fornecedor e/ou o valor (reajuste) antes de
--    comprar. O item volta para a aprovação comercial, e o aprovador vê o que estava aprovado e o que mudou.
alter table pedido_itens add column reaprovacao jsonb;
