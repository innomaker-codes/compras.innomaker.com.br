-- Calendário (17/12/2026): feriados e eventos da empresa são editados no próprio Calendário (Tarefas › Calendário)
-- pelo ADM e pelo RH, mas nada muda sem a aprovação do Diretor do centro "Diretoria" (quem pediu não aprova:
-- se for o próprio Diretor, ou se a Diretoria não tiver Diretor, decide o ADM). Cada pedido guarda o que muda;
-- só a aprovação grava no feriado ou no evento (e no banco de horas).
create table calendario_mudancas (
  id serial primary key,
  entidade text not null check (entidade in ('FERIADO', 'EVENTO')),
  acao text not null check (acao in ('CRIAR', 'ALTERAR', 'EXCLUIR')),
  alvo_id integer,
  alvo_versao integer,
  dados jsonb,
  antes jsonb,
  resumo text not null,
  estado text not null default 'AGUARDANDO' check (estado in ('AGUARDANDO', 'APROVADA', 'RECUSADA', 'CANCELADA')),
  aprovador_id integer references usuarios(id),
  solicitado_por integer not null references usuarios(id),
  criado_em timestamptz not null default now(),
  decidido_por integer references usuarios(id),
  decidido_em timestamptz,
  motivo text,
  versao integer not null default 1,
  check ((acao = 'CRIAR') = (alvo_id is null))
);
create index calendario_mudancas_aguardando on calendario_mudancas (estado) where estado = 'AGUARDANDO';
-- Um pedido por vez para o mesmo feriado ou evento.
create unique index calendario_mudancas_um_por_alvo on calendario_mudancas (entidade, alvo_id) where estado = 'AGUARDANDO' and alvo_id is not null;
