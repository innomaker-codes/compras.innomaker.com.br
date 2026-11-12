-- Nova tela de solicitação: cada item tem frete, prioridade e data desejada próprios.
alter table pedido_itens add column frete numeric(14, 2) not null default 0;
alter table pedido_itens add column prioridade text not null default 'MEDIA'
  check (prioridade in ('BAIXA', 'MEDIA', 'ALTA', 'URGENTE'));
alter table pedido_itens add column data_desejada date;

-- Quem pode pedir para cada projeto: o grupo do Authelia (lldap) "Projeto_<nome do projeto>".
-- Quando o nome do grupo não bate com o nome do projeto (ex.: "Projeto_Linave&Servinave"),
-- o Financeiro informa aqui o nome exato do grupo.
alter table centros_custo add column grupo_acesso text not null default '';
