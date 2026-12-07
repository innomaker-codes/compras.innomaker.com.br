-- Mantenha fórmulas e nomes personalizados. Acrescente o subtotal operacional
-- sem mudar a apuração do resultado líquido já existente.
update fin_cfg_dre_linhas set nome = '= Lucro bruto', versao = versao + 1, atualizado_em = now()
  where codigo = 'MB' and nome = '= Margem bruta (de contribuição)';
insert into fin_cfg_dre_linhas (ordem, codigo, nome, formula, sentido, tipo, formato, destaque)
  values (85, 'EBIT', '= Resultado operacional antes do financeiro', 'L(EBITDA) - L(DA)', 'C', 'LINHA', 'MOEDA', true)
  on conflict (codigo) do nothing;
