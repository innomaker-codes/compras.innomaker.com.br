-- Suprimentos muda a quantidade de uma compra já registrada (decisão de 14/12/2026), até o Financeiro
-- registrar o pagamento. Até o valor aprovado, a mudança vale na hora. Acima, ela espera o Gerente e depois
-- o Diretor do centro; enquanto isso a compra segue com a quantidade e o valor antigos e o Financeiro não
-- registra o pagamento. A mudança pendente fica aqui (null = nenhuma); as decisões vão para "decisoes".
alter table compras add column alteracao_quantidade jsonb;
