-- Tarefas (decisões de 09/12/2026). Uma aba "Tarefas" para todos, com as tarefas dos cronogramas e as
-- tarefas avulsas (fora de projeto):
--  - Avulsa: quem é Gerente, Gestor ou Diretor de alguma área ou projeto (ou o ADM) cria e passa para
--    qualquer pessoa. Quem criou confere.
--  - Do cronograma: quem confere é o Gerente do projeto (se ele for o responsável, o Diretor).
--  - Quem recebeu escreve anotações (quem confere também vê) e conversa com quem confere. Ao concluir,
--    quem confere é avisado e confere: aprova ou devolve com o motivo.
-- Só cria tabelas e colunas: nada que já existe é apagado.

-- 1) Tarefa avulsa.
create table tarefas (
  id             integer generated always as identity primary key,
  titulo         text not null,
  descricao      text not null default '',
  centro_id      integer references centros_custo (id),   -- área ou projeto de referência (opcional)
  responsavel_id integer not null references usuarios (id),
  criado_por     integer not null references usuarios (id), -- quem passou a tarefa e confere
  prazo          date,
  situacao       text not null default 'A_FAZER' check (situacao in ('A_FAZER', 'FAZENDO', 'FEITO', 'CANCELADA')),
  conferencia    text check (conferencia in ('PENDENTE', 'CONFERIDA', 'DEVOLVIDA')),
  concluida_em   timestamptz,
  conferida_por  integer references usuarios (id),
  conferida_em   timestamptz,
  motivo         text not null default '',               -- da devolução ou do cancelamento
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  versao         integer not null default 1,
  check (responsavel_id <> criado_por)
);
create index tarefas_responsavel on tarefas (responsavel_id);
create index tarefas_criado_por on tarefas (criado_por);

-- 2) Conferência das tarefas do cronograma (a situação e o % continuam os mesmos de antes).
alter table eng_tarefas add column conferencia text check (conferencia in ('PENDENTE', 'CONFERIDA', 'DEVOLVIDA'));
alter table eng_tarefas add column concluida_em timestamptz;
alter table eng_tarefas add column conferida_por integer references usuarios (id);
alter table eng_tarefas add column conferida_em timestamptz;

-- 3) Anotações de quem recebeu a tarefa (de cronograma ou avulsa).
create table tarefa_anotacoes (
  id            integer generated always as identity primary key,
  eng_tarefa_id integer references eng_tarefas (id) on delete cascade,
  tarefa_id     integer references tarefas (id) on delete cascade,
  usuario_id    integer not null references usuarios (id),
  texto         text not null,
  criado_em     timestamptz not null default now(),
  check (num_nonnulls(eng_tarefa_id, tarefa_id) = 1)
);
create index tarefa_anotacoes_eng on tarefa_anotacoes (eng_tarefa_id);
create index tarefa_anotacoes_avulsa on tarefa_anotacoes (tarefa_id);

-- 4) Conversa da tarefa avulsa (a do cronograma continua nos comentários da tarefa, eng_comentarios).
create table tarefa_mensagens (
  id         integer generated always as identity primary key,
  tarefa_id  integer not null references tarefas (id) on delete cascade,
  usuario_id integer not null references usuarios (id),
  texto      text not null,
  criado_em  timestamptz not null default now()
);
create index tarefa_mensagens_tarefa on tarefa_mensagens (tarefa_id);

-- 5) Segurança por linha: quem está logado (as rotas decidem quem vê cada tarefa).
alter table tarefas enable row level security;
alter table tarefa_anotacoes enable row level security;
alter table tarefa_mensagens enable row level security;
create policy logado on tarefas for all to compras_app using (app_logado()) with check (app_logado());
create policy logado on tarefa_anotacoes for all to compras_app using (app_logado()) with check (app_logado());
create policy logado on tarefa_mensagens for all to compras_app using (app_logado()) with check (app_logado());
