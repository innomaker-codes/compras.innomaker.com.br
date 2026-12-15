-- Virada do banco de horas (15/12/2026, docs/rh.md "Virada da planilha antiga").
-- Até a véspera da virada vale o saldo que o RH fechou na planilha antiga. Os créditos avulsos dela viram
-- lançamentos (rh_creditos, origem_global 'google-rh:Creditos:…') e o resto vira o crédito inicial de cada
-- pessoa. Da virada em diante o sistema calcula sozinho pelas batidas. A data fica em configuracoes
-- (rh_banco_virada) e é gravada pela importação (scripts/importar-rh-virada.mjs).

-- 1) Eventos do calendário antigo: a chave evita duplicar quando a importação se repete.
alter table rh_eventos add column origem_legada text;
create unique index rh_eventos_origem on rh_eventos (origem_legada) where origem_legada is not null;

-- 2) O calendário da Innomaker é o de Niterói: entra São João Batista (24/06) e saem os feriados de
--    São Gonçalo. Nada é apagado: as datas de São Gonçalo ficam registradas com "não conta".
update feriados
   set conta = false, versao = versao + 1, atualizado_em = now(),
       observacao = trim(observacao || ' Desligado em 15/12/2026: a Innomaker segue o calendário de Niterói.')
 where conta and (chave like 'municipal:aniversario-sao-goncalo:%' or chave like 'municipal:sao-goncalo-amarante:%');
insert into feriados (data, nome, abrangencia, observacao, chave)
select make_date(a.ano, 6, 24), 'São João Batista (padroeiro de Niterói)', 'MUNICIPAL', 'Niterói.', 'municipal:sao-joao-batista:' || a.ano
  from (select distinct extract(year from data)::int as ano from feriados where chave is not null) a
on conflict (chave) do nothing;
