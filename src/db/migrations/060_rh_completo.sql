-- O resto da Central de RH antiga (arquivo HTML.RH), decisões de 09/12/2026 (tarde). O ponto continua
-- vindo do PontoFácil. Só cria tabelas e colunas novas: nada que já existe é apagado ou alterado.
--  - Estrutura organizacional (ADM › Configurações): cargos, setores, departamentos e tipos de evento.
--  - Eventos (ADM › Configurações): o ADM cadastra direto, sem aprovação; aparecem no Calendário de todos.
--    O tipo decide se o evento abona as horas previstas e se as horas trabalhadas contam em dobro.
--  - Ficha do funcionário (só o RH vê): dados pessoais, contato, endereço, formação e pagamento, foto e CPF.
--  - Planilha de Horas (Tarefas): grade de meia em meia hora (Trabalho, Almoço, Aula), com versões por
--    período e data de vigência. Ela dá o previsto do banco de horas; sem planilha, vale a jornada antiga.
--  - Crédito inicial do banco de horas (saldo de abertura) e o departamento de cada funcionário.

-- 1) Cargos, setores e departamentos: listas simples (sem hierarquia). A ficha guarda o nome.
create table rh_estrutura (
  id          integer generated always as identity primary key,
  tipo        text not null check (tipo in ('CARGO', 'SETOR', 'DEPARTAMENTO')),
  nome        text not null,
  descricao   text not null default '',
  criado_por  integer references usuarios (id),
  criado_em   timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  versao      integer not null default 1
);
create unique index rh_estrutura_nome on rh_estrutura (tipo, lower(nome));

-- 2) Tipos de evento. modo: DIA (o dia inteiro), PERIODO (datas, sem horas), HORAS (um dia, com início e fim).
create table rh_tipos_evento (
  id          integer generated always as identity primary key,
  nome        text not null,
  organizador text not null default '',
  descricao   text not null default '',
  modo        text not null default 'DIA' check (modo in ('DIA', 'PERIODO', 'HORAS')),
  abona       boolean not null default false,   -- abona as horas previstas no período do evento
  dobra       boolean not null default false,   -- horas trabalhadas no evento contam em dobro (exceto estagiários)
  ativo       boolean not null default true,
  cor         text not null default '#4caf50',
  icone       text not null default '📌',
  criado_por  integer references usuarios (id),
  criado_em   timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  versao      integer not null default 1
);
create unique index rh_tipos_evento_nome on rh_tipos_evento (lower(nome));

-- Tipos que já existiam no sistema antigo (Feriado fica na tela Feriados do ADM).
insert into rh_tipos_evento (nome, organizador, descricao, modo, abona, dobra, cor, icone) values
  ('Reunião', 'Innomaker', 'Reunião geral ou de equipe.', 'HORAS', false, false, '#2563eb', '👥'),
  ('Férias coletivas', 'RH', 'Férias coletivas da empresa: abona as horas previstas.', 'PERIODO', true, false, '#8b5cf6', '🏖️'),
  ('Carnaval', 'RH', 'Ponto facultativo de Carnaval: abona as horas previstas.', 'PERIODO', true, false, '#f59e0b', '🎭'),
  ('Recesso', 'RH', 'Recesso da empresa: abona as horas previstas.', 'PERIODO', true, false, '#64748b', '🛑'),
  ('Período letivo', 'RH', 'Início e fim do semestre das universidades.', 'PERIODO', false, false, '#0ea5e9', '🎓'),
  ('Evento', 'Innomaker', 'Feira, visita ou evento da empresa.', 'HORAS', false, false, '#22c55e', '📌'),
  ('Trabalho', 'Innomaker', 'Trabalho fora do horário (ex.: evento no fim de semana): as horas contam em dobro.', 'HORAS', false, true, '#dc2626', '🛠️'),
  ('Aniversário', 'RH', 'Aniversário de alguém da equipe.', 'DIA', false, false, '#14b8a6', '🎂');

-- 3) Eventos. usuario_id vazio = vale para todos os funcionários.
create table rh_eventos (
  id          integer generated always as identity primary key,
  titulo      text not null,
  tipo_id     integer not null references rh_tipos_evento (id),
  usuario_id  integer references usuarios (id),
  data        date not null,
  data_fim    date not null,
  hora_inicio time,
  hora_fim    time,
  descricao   text not null default '',
  ativo       boolean not null default true,      -- excluído: some do calendário e do banco (fica no histórico)
  criado_por  integer references usuarios (id),
  criado_em   timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  versao      integer not null default 1,
  check (data_fim >= data),
  check (hora_inicio is null or hora_fim > hora_inicio)
);
create index rh_eventos_datas on rh_eventos (data, data_fim) where ativo;

-- 4) Funcionário: departamento (para filtros) e crédito inicial do banco de horas (saldo de abertura, em minutos).
alter table rh_funcionarios add column departamento text not null default '';
alter table rh_funcionarios add column credito_inicial_min integer not null default 0;

-- 5) Ficha (dados pessoais): só o RH lê e grava (como o salário).
create table rh_fichas (
  usuario_id    integer primary key references rh_funcionarios (usuario_id),
  cpf           text not null default '',
  foto          text not null default '',           -- data:image/jpeg;base64 (até 250 px)
  dados         jsonb not null default '{}',        -- campos da ficha (lista fechada nas rotas)
  atualizado_por integer references usuarios (id),
  atualizado_em timestamptz not null default now(),
  versao        integer not null default 1
);
create unique index rh_fichas_cpf on rh_fichas (cpf) where cpf <> '';

-- 6) Planilha de Horas: cada versão vale a partir da vigência. blocos: { "1-08:00": "T" } (dia da semana
--    0 = domingo ... 6 = sábado, hora do bloco de 30 min; T = trabalho, A = almoço, E = aula).
create table rh_planilhas (
  id          integer generated always as identity primary key,
  usuario_id  integer not null references rh_funcionarios (usuario_id),
  periodo     text not null check (periodo ~ '^[0-9]{4}\.[12]$'),
  vigencia    date not null,
  blocos      jsonb not null default '{}',
  rotulo      text not null default '',
  criado_por  integer references usuarios (id),
  criado_em   timestamptz not null default now()
);
create index rh_planilhas_usuario on rh_planilhas (usuario_id, vigencia desc, id desc);

alter table rh_estrutura enable row level security;
alter table rh_tipos_evento enable row level security;
alter table rh_eventos enable row level security;
alter table rh_fichas enable row level security;
alter table rh_planilhas enable row level security;
create policy logado on rh_estrutura for all to compras_app using (app_logado()) with check (app_logado());
create policy logado on rh_tipos_evento for all to compras_app using (app_logado()) with check (app_logado());
create policy logado on rh_eventos for all to compras_app using (app_logado()) with check (app_logado());
create policy rh on rh_fichas for all to compras_app using (app_tem_area('rh')) with check (app_tem_area('rh'));
create policy logado on rh_planilhas for all to compras_app using (app_logado()) with check (app_logado());
