-- Engenharia (docs/engenharia.md, decisões de 09/12/2026): cronograma e tarefas dos projetos, calendário
-- de feriados, horas trabalhadas com custo (HH) e o custo de HH levado ao Financeiro por projeto.
-- Só cria tabelas e duas contas novas: nada que já existe é apagado ou alterado.

-- 1) Feriados. O ADM cuida (ADM › Feriados). Os padrões (nacionais, estado do Rio de Janeiro e São Gonçalo)
--    entram pelo sistema (src/lib/feriados.js) com uma chave, para não entrar duas vezes. O ADM inclui
--    outros, muda o nome e marca se a data conta como feriado. Nada é apagado: "não conta" desliga a data.
create table feriados (
  id            integer generated always as identity primary key,
  data          date not null,
  nome          text not null,
  abrangencia   text not null check (abrangencia in ('NACIONAL', 'ESTADUAL', 'MUNICIPAL', 'EMPRESA')),
  internacional boolean not null default false,  -- data mundial que também é feriado aqui
  conferir      boolean not null default false,  -- a pesquisa não confirmou: o ADM decide
  conta         boolean not null default true,   -- false: a data fica registrada, mas é dia útil
  observacao    text not null default '',
  chave         text unique,                     -- só nos padrões (ex.: nacional:natal:2026)
  criado_por    integer references usuarios (id),
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  versao        integer not null default 1
);
create index feriados_data on feriados (data);

-- 2) Cronograma de cada projeto (centro de custo do tipo PROJETO).
--    dias_semana: 0 = domingo ... 6 = sábado. O Gerente escolhe; os feriados vêm do calendário acima.
create table eng_projetos (
  centro_id      integer primary key references centros_custo (id),
  inicio         date,
  dias_semana    integer[] not null default '{1,2,3,4,5}',
  linha_base_em  timestamptz,
  linha_base_por integer references usuarios (id),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  versao         integer not null default 1
);

create table eng_tarefas (
  id              integer generated always as identity primary key,
  centro_id       integer not null references centros_custo (id),
  pai_id          integer references eng_tarefas (id),     -- fase (tarefa resumo) em que a tarefa está
  ordem           integer not null default 0,
  nome            text not null,
  descricao       text not null default '',
  duracao         integer not null default 1 check (duracao >= 0),   -- dias úteis
  marco           boolean not null default false,
  inicio_fixo     date,                                    -- "não começar antes de"
  prazo           date,                                    -- data limite combinada
  progresso       integer not null default 0 check (progresso between 0 and 100),
  situacao        text not null default 'A_FAZER' check (situacao in ('A_FAZER', 'FAZENDO', 'FEITO')),
  responsavel_id  integer references usuarios (id),
  horas_previstas numeric(8, 2) check (horas_previstas >= 0),
  -- Datas calculadas pelo cronograma (src/lib/cronograma.js), guardadas para listas, calendário e avisos.
  inicio          date,
  fim             date,
  folga           integer,
  critica         boolean not null default false,
  resumo          boolean not null default false,
  -- Linha de base: cópia das datas quando o Gerente salva a linha de base.
  base_inicio     date,
  base_fim        date,
  base_duracao    integer,
  ms_uid          integer,                                 -- UID da tarefa no MS Project (importação)
  atraso_avisado_em date,
  criado_por      integer references usuarios (id),
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  versao          integer not null default 1
);
create index eng_tarefas_centro on eng_tarefas (centro_id, ordem);
create index eng_tarefas_responsavel on eng_tarefas (responsavel_id);

create table eng_dependencias (
  id              integer generated always as identity primary key,
  centro_id       integer not null references centros_custo (id),
  tarefa_id       integer not null references eng_tarefas (id) on delete cascade,
  predecessora_id integer not null references eng_tarefas (id) on delete cascade,
  tipo            text not null default 'FS' check (tipo in ('FS', 'SS', 'FF', 'SF')),
  defasagem       integer not null default 0,              -- dias úteis (negativo = adiantamento)
  unique (tarefa_id, predecessora_id),
  check (tarefa_id <> predecessora_id)
);
create index eng_dependencias_centro on eng_dependencias (centro_id);

create table eng_comentarios (
  id         integer generated always as identity primary key,
  tarefa_id  integer not null references eng_tarefas (id) on delete cascade,
  usuario_id integer not null references usuarios (id),
  texto      text not null,
  criado_em  timestamptz not null default now()
);
create index eng_comentarios_tarefa on eng_comentarios (tarefa_id);

-- Solicitações de compra (itens) de que a tarefa precisa. Aviso quando a entrega prevista passa do início.
create table eng_tarefa_compras (
  tarefa_id  integer not null references eng_tarefas (id) on delete cascade,
  item_id    integer not null references pedido_itens (id),
  criado_por integer references usuarios (id),
  criado_em  timestamptz not null default now(),
  avisado_em date,
  primary key (tarefa_id, item_id)
);

-- 3) Valor da hora de cada pessoa: sai do salário mensal que o RH cadastra (docs/rh.md), pela função
--    eng_valor_hora(usuario, data), criada na migração do RH (054_rh.sql).

-- 4) Fechamento mensal do HH: um lançamento por projeto e mês no razão (D custo de mão de obra do projeto,
--    C redutora da despesa com pessoal). Reabrir estorna o lançamento; nada é apagado.
create table hh_fechamentos (
  id            integer generated always as identity primary key,
  mes           date not null check (extract(day from mes) = 1),
  centro_id     integer not null references centros_custo (id),
  horas         numeric(10, 2) not null,
  valor         numeric(14, 2) not null,
  detalhe       jsonb not null default '[]',               -- por pessoa: horas, valor da hora e valor
  chave         text not null unique,                      -- chave do lançamento no razão
  estado        text not null default 'LANCADO' check (estado in ('LANCADO', 'ESTORNADO')),
  criado_por    integer references usuarios (id),
  criado_em     timestamptz not null default now(),
  estornado_por integer references usuarios (id),
  estornado_em  timestamptz,
  motivo_estorno text not null default ''
);
create index hh_fechamentos_mes on hh_fechamentos (mes, centro_id);

-- O mês do projeto já foi fechado? Quem lança horas não lê os fechamentos (só o Financeiro), por isso a função.
create function eng_mes_fechado(p_centro integer, p_data date) returns boolean
  language sql stable security definer set search_path = public as $$
    select exists (select 1 from hh_fechamentos where centro_id = p_centro and estado = 'LANCADO'
                    and mes = date_trunc('month', p_data)::date)
  $$;

-- 5) Horas trabalhadas, por tarefa. Quem aprova: o Gerente do projeto (ou o substituto); quem lança não
--    aprova as próprias horas (sobe um nível: Diretor; depois o ADM).
create table eng_horas (
  id            integer generated always as identity primary key,
  centro_id     integer not null references centros_custo (id),
  tarefa_id     integer not null references eng_tarefas (id),
  usuario_id    integer not null references usuarios (id),
  data          date not null,
  horas         numeric(5, 2) not null check (horas > 0 and horas <= 24),
  descricao     text not null default '',
  estado        text not null default 'AGUARDANDO' check (estado in ('AGUARDANDO', 'APROVADA', 'RECUSADA')),
  decidido_por  integer references usuarios (id),
  decidido_em   timestamptz,
  motivo        text not null default '',
  -- Preenchidos no fechamento do mês (valor da hora congelado).
  fechamento_id integer references hh_fechamentos (id),
  valor_hora    numeric(12, 2),
  custo         numeric(14, 2),
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  versao        integer not null default 1
);
create index eng_horas_centro on eng_horas (centro_id, data);
create index eng_horas_usuario on eng_horas (usuario_id, data);
create index eng_horas_estado on eng_horas (estado) where estado = 'AGUARDANDO';

-- 6) Contas do custo de HH (estrutura Innomaker, src/lib/fin-innomaker.js). Usadas pelas regras de
--    lançamento: não podem ser desativadas. Se o código já existir, nada é mudado (o fechamento confere o nome).
insert into fin_contas (codigo, nome, pai_id, tipo, natureza, analitica, linha_dre, sistema, semente)
select '4.10.04', 'Mão de obra de projetos (HH)', id, 'CUSTO', 'D', true, 'CD', true, true from fin_contas where codigo = '4.10'
on conflict (codigo) do nothing;
insert into fin_contas (codigo, nome, pai_id, tipo, natureza, analitica, linha_dre, sistema, semente)
select '4.21.10', '(-) Mão de obra apropriada a projetos (HH)', id, 'DESPESA', 'D', true, 'DO', true, true from fin_contas where codigo = '4.21'
on conflict (codigo) do nothing;

-- 7) Segurança por linha: quem está logado lê e grava (as rotas decidem quem pode o quê);
--    fechamentos só o Financeiro (e o ADM).
alter table feriados enable row level security;
alter table eng_projetos enable row level security;
alter table eng_tarefas enable row level security;
alter table eng_dependencias enable row level security;
alter table eng_comentarios enable row level security;
alter table eng_tarefa_compras enable row level security;
alter table eng_horas enable row level security;
alter table hh_fechamentos enable row level security;
create policy logado on feriados for all to compras_app using (app_logado()) with check (app_logado());
create policy logado on eng_projetos for all to compras_app using (app_logado()) with check (app_logado());
create policy logado on eng_tarefas for all to compras_app using (app_logado()) with check (app_logado());
create policy logado on eng_dependencias for all to compras_app using (app_logado()) with check (app_logado());
create policy logado on eng_comentarios for all to compras_app using (app_logado()) with check (app_logado());
create policy logado on eng_tarefa_compras for all to compras_app using (app_logado()) with check (app_logado());
create policy logado on eng_horas for all to compras_app using (app_logado()) with check (app_logado());
create policy financeiro on hh_fechamentos for all to compras_app using (app_tem_area('financeiro')) with check (app_tem_area('financeiro'));
