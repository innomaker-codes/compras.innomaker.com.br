-- Pessoa excluída em Acessos que tem histórico no sistema: some da lista e não entra mais,
-- mas o cadastro fica para os registros antigos continuarem mostrando o nome.
alter table usuarios add column excluido boolean not null default false;
