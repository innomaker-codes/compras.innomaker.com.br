-- 1) Vencimento do pagamento da compra (boleto, prazo combinado). Informado na compra, pelo Financeiro,
--    ou lido da nota fiscal (duplicatas do XML). Contas a pagar fica em ordem de vencimento.
alter table compras add column vencimento date;

-- 2) Nota fiscal lida do XML anexado à compra: chave, número, emitente, valor, vencimentos e o que não
--    bateu com a compra (CNPJ do fornecedor, valor). Serve à conferência antes do pagamento.
create table notas_fiscais (
  id                 integer generated always as identity primary key,
  compra_id          integer not null references compras (id),
  documento_id       integer references documentos (id),
  chave              text not null default '',
  numero             text not null default '',
  serie              text not null default '',
  emissao            date,
  cnpj_emitente      text not null default '',
  nome_emitente      text not null default '',
  valor              numeric(14, 2) not null default 0,
  vencimentos        jsonb not null default '[]',
  divergencias       jsonb not null default '[]',
  criado_em          timestamptz not null default now()
);
create index notas_fiscais_compra on notas_fiscais (compra_id);

alter table notas_fiscais enable row level security;
create policy ler on notas_fiscais for select to compras_app using (app_logado());
create policy gravar on notas_fiscais for all to compras_app
  using (app_tem_area('suprimentos', 'financeiro')) with check (app_tem_area('suprimentos', 'financeiro'));

-- 3) Conferência antes de pagar (pedido × recebimento × nota). Desligada: só mostra o que não bate.
--    Ligada: o Financeiro só paga com a nota sem divergência e a mercadoria recebida.
insert into configuracoes (chave, valor) values ('exigir_conferencia_para_pagar', 'false') on conflict do nothing;
