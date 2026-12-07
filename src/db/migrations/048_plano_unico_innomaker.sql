-- Plano único: a simulação passa a usar só a estrutura Innomaker (047). As contas genéricas de
-- receita, dedução, custo e despesa que a duplicam (3.1, 3.2, 3.9, 4.0 a 4.7 e 6.1.01) ficam
-- inativas: somem dos formulários e da DRE, sem apagar nada. O que já foi lançado nelas continua
-- no razão e aparece na DRE como "fora do plano", para reclassificar.
-- Ficam ativas: 4.8 Depreciação, 5 Resultado financeiro, ativo, passivo e patrimônio.
update fin_contas set ativo = false, atualizado_em = now(), versao = versao + 1
 where semente and ativo
   and (codigo ~ '^3\.(1|2|9)(\.|$)' or codigo ~ '^4\.[0-7](\.|$)' or codigo = '6.1.01');
