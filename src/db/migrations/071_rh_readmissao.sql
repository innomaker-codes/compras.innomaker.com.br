-- Desligamento e readmissão (decisão de 14/12/2026).
-- Ao desligar, o RH escolhe o motivo. A pessoa volta pelo botão Readmitir, com a nova data de admissão:
-- o cadastro é o mesmo, o período anterior vai para as Observações do funcionário e o banco de horas e os
-- pontos de férias recomeçam (créditos e pedidos de férias antes de readmitido_em não contam mais).
alter table rh_funcionarios add column motivo_desligamento text not null default ''
  check (motivo_desligamento in ('', 'DEMITIDO', 'PEDIU_DEMISSAO', 'FIM_CONTRATO', 'OUTRO'));
alter table rh_funcionarios add column readmitido_em date;
