-- Matrícula/admissão e início do banco não determinam a aquisição de férias.
-- A efetivação vem da coluna própria do cadastro oficial; não é inferida da matrícula.
alter table rh_funcionarios add column efetivacao date;
