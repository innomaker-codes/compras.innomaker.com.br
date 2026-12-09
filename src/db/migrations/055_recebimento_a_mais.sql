-- Chegou mais do que foi comprado (decisão de 09/12/2026): o recebimento aceita quantidade acima do saldo,
-- com o motivo nas observações (bonificação, envio a mais do fornecedor). Aqui fica quanto veio a mais
-- em cada chegada, para a tela da compra e a conferência do Financeiro.
-- Só acrescenta uma coluna: nada que já existe é apagado.
alter table recebimentos add column a_mais numeric(14, 3) not null default 0;
