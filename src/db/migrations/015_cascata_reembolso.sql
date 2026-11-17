-- Compra cancelada cancela o reembolso ligado a ela. Se o reembolso já tinha pagamento,
-- o valor pago vira um estorno a receber de quem recebeu, acompanhado pelo Financeiro.
alter table reembolsos add column estorno_pendente boolean not null default false;
alter table reembolsos add column estorno_valor numeric(14, 2);
alter table reembolsos add column estorno_recebido_em date;
