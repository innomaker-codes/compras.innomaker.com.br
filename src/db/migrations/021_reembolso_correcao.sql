-- Reembolso devolvido pelo Financeiro para correção (comprovante errado, solicitação duplicada,
-- valor diferente da nota fiscal…). Quem pediu corrige e reenvia; ele volta para aprovação.
alter table reembolsos drop constraint if exists reembolsos_estado_check;
alter table reembolsos add constraint reembolsos_estado_check
  check (estado in ('AGUARDANDO_APROVACAO', 'APROVADO', 'CORRECAO', 'RECUSADO', 'PAGO', 'CANCELADO'));
