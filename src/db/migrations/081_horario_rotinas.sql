-- Horário comum definido em 17/12/2026: rotinas diárias e resumo semanal às 9h.
-- A configuração continua editável pelo ADM e passa a reger todas as rotinas diárias.
insert into configuracoes (chave, valor) values ('lembrete_hora', '9')
on conflict (chave) do update set valor = '9', atualizado_em = now();
