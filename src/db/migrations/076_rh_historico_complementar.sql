-- Créditos antigos preservados para conferência: esta tabela nunca participa do saldo.
create table rh_creditos_legados (
  id integer generated always as identity primary key,
  usuario_id integer not null references usuarios(id),
  origem text not null unique,
  data date not null, competencia date,
  quantidade_original text not null,
  tipo_original text not null default '',
  classificacao text not null check(classificacao in ('FECHAMENTO_MENSAL','ESPECIAL','ESTORNO','CONFERIR')),
  motivo text not null default '', observacao text not null default '',
  responsavel text not null default '', comprovante_url text,
  status_original text not null default '', fonte jsonb not null,
  criado_em timestamptz not null default now(), atualizado_em timestamptz not null default now()
);
create index rh_creditos_legados_pessoa on rh_creditos_legados(usuario_id,competencia,data);
alter table rh_creditos_legados enable row level security;
create policy ler_creditos_legados on rh_creditos_legados for select to compras_app using(app_logado());
create policy gravar_creditos_legados on rh_creditos_legados for all to compras_app using(app_tem_area('rh')) with check(app_tem_area('rh'));
-- A migração 074 já define a origem dos eventos do calendário.
alter table feriados add column origem_legada text unique;
