-- As conferências que rodam no fim da transação (o lançamento fecha, o rateio soma o valor da conta)
-- leem as tabelas do Financeiro como sistema. Com o Financeiro ligado aos registros reais, uma compra
-- gravada por Suprimentos ou um reembolso aprovado pelo Gerente gera lançamentos; sem isto, a conferência
-- rodaria com o acesso de quem gravou, não enxergaria as linhas e recusaria a gravação.
alter function fin_confere_lancamento() security definer set search_path = public;
alter function fin_confere_rateio() security definer set search_path = public;
