-- Compra com mais de um pagamento: além do valor principal (produto, pago por quem consta em
-- "Quem paga"), a compra pode ter despesas à parte (frete, retirada etc.), cada uma com quem pagou
-- e o seu comprovante. Despesa paga por funcionário gera um reembolso próprio para ele; paga pela
-- Empresa entra em Contas a pagar junto com a compra. O valor_total da compra é a soma de tudo.
create table compra_despesas (
  id             integer generated always as identity primary key,
  compra_id      integer not null references compras (id),
  tipo           text not null check (tipo in ('PRODUTO', 'FRETE', 'OUTRO')),
  descricao      text not null default '',
  valor          numeric(14, 2) not null check (valor > 0),
  data           date not null,
  quem_paga      text not null check (quem_paga in ('EMPRESA', 'FUNCIONARIO')),
  funcionario_id integer references usuarios (id),
  comprovante_id integer references documentos (id),
  reembolso_id   integer references reembolsos (id),
  criado_por     integer references usuarios (id),
  criado_em      timestamptz not null default now(),
  check ((quem_paga = 'FUNCIONARIO') = (funcionario_id is not null))
);
create index compra_despesas_compra on compra_despesas (compra_id);

alter table compra_despesas enable row level security;
create policy ler on compra_despesas for select to compras_app using (app_logado());
create policy incluir on compra_despesas for insert to compras_app with check (app_tem_area('suprimentos'));
create policy alterar on compra_despesas for update to compras_app using (app_tem_area('suprimentos', 'financeiro'));

-- Uma compra pode ter vários reembolsos: o do valor principal (no máximo um) e um por despesa à parte.
alter table reembolsos add column despesa_extra boolean not null default false;
drop index if exists reembolsos_compra_uk;
create unique index reembolsos_compra_uk on reembolsos (compra_id) where compra_id is not null and not despesa_extra;
