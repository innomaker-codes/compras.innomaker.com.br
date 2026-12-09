-- RH (docs/rh.md, decisões de 09/12/2026): a Central de RH do "Sistema Innomaker" trazida para cá.
-- Só o grupo RH (área rh) vê e altera o RH de todos; cada pessoa vê o que é seu e pede folga e férias.
-- O RH cadastra os funcionários e o salário mensal; no fim do mês a folha vai para o Diretor aprovar e,
-- aprovada, vira Contas a pagar no Financeiro. O valor da hora do HH dos projetos sai do salário (÷ 220).
-- Só cria tabelas e amplia a lista de origens dos títulos: nada que já existe é apagado.

-- 1) Funcionários: quem tem cadastro aqui é funcionário. Gestor e Diretor aprovam folgas e férias.
create table rh_funcionarios (
  usuario_id    integer primary key references usuarios (id),
  matricula     text not null default '',
  cargo         text not null default '',
  setor         text not null default '',
  vinculo       text not null default 'CLT' check (vinculo in ('CLT', 'ESTAGIO', 'PJ', 'BOLSISTA')),
  admissao      date,
  desligamento  date,
  gestor_id     integer references usuarios (id),
  diretor_id    integer references usuarios (id),
  banco_inicio  date,                               -- o banco de horas conta a partir daqui (vazio: primeiro ponto)
  observacao    text not null default '',
  criado_por    integer references usuarios (id),
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  versao        integer not null default 1
);
create unique index rh_funcionarios_matricula on rh_funcionarios (matricula) where matricula <> '';

-- 2) Salário mensal, com data de início: um aumento não muda o passado.
create table rh_salarios (
  id         integer generated always as identity primary key,
  usuario_id integer not null references rh_funcionarios (usuario_id),
  salario    numeric(12, 2) not null check (salario > 0),
  inicio     date not null,
  observacao text not null default '',
  criado_por integer references usuarios (id),
  criado_em  timestamptz not null default now(),
  unique (usuario_id, inicio)
);

-- Valor da hora para o custo de HH: salário vigente na data ÷ 220 (divisor da CLT para 44 h por semana).
-- security definer: quem vê o custo do projeto não lê os salários.
create or replace function eng_valor_hora(p_usuario integer, p_data date) returns numeric
  language sql stable security definer set search_path = public as $$
    select round(salario / 220, 2) from rh_salarios where usuario_id = p_usuario and inicio <= p_data order by inicio desc limit 1
  $$;

-- 3) Jornada (planilha de horas), com data de início. dias_semana: 0 = domingo ... 6 = sábado.
create table rh_jornadas (
  id               integer generated always as identity primary key,
  usuario_id       integer not null references rh_funcionarios (usuario_id),
  inicio           date not null,
  dias_semana      integer[] not null default '{1,2,3,4,5}',
  entrada          time not null default '08:00',
  intervalo_inicio time,
  intervalo_fim    time,
  saida            time not null default '18:00',
  observacao       text not null default '',
  criado_por       integer references usuarios (id),
  criado_em        timestamptz not null default now(),
  unique (usuario_id, inicio)
);

-- 4) Ponto: um registro por pessoa e dia, com as marcações (entrada e saída). O RH lança e corrige.
create table rh_ponto (
  id            integer generated always as identity primary key,
  usuario_id    integer not null references rh_funcionarios (usuario_id),
  data          date not null,
  marcacoes     jsonb not null default '[]',       -- [{ "hora": "08:00", "tipo": "ENTRADA" | "SAIDA" }]
  observacao    text not null default '',
  criado_por    integer references usuarios (id),
  atualizado_por integer references usuarios (id),
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  versao        integer not null default 1,
  unique (usuario_id, data)
);

-- 5) Créditos e débitos do banco de horas (folga aprovada, ajuste do RH). O saldo do dia a dia é calculado.
create table rh_creditos (
  id         integer generated always as identity primary key,
  usuario_id integer not null references rh_funcionarios (usuario_id),
  data       date not null,
  horas      numeric(7, 2) not null check (horas <> 0),
  tipo       text not null check (tipo in ('FOLGA', 'AJUSTE', 'ESTORNO_FOLGA')),
  motivo     text not null default '',
  pedido_id  integer,
  criado_por integer references usuarios (id),
  criado_em  timestamptz not null default now()
);
create index rh_creditos_usuario on rh_creditos (usuario_id, data);

-- 6) Pedidos: férias, folga do banco de horas, atestado e dia de prova.
--    Férias: RH → Gestor → Diretor. Folga: RH → Gestor (desconta do banco na aprovação final).
--    Atestado: só o RH. Prova: só o Gestor. Quem pede nunca aprova o próprio pedido (sobe um nível).
create table rh_pedidos (
  id            integer generated always as identity primary key,
  usuario_id    integer not null references rh_funcionarios (usuario_id),
  tipo          text not null check (tipo in ('FERIAS', 'FOLGA', 'ATESTADO', 'PROVA')),
  inicio        date not null,
  fim           date not null,
  horas         numeric(6, 2),                     -- folga e prova: horas do dia; vazio = dias inteiros
  motivo        text not null default '',
  documento_id  integer references documentos (id),
  estado        text not null check (estado in ('PENDENTE_RH', 'PENDENTE_GESTOR', 'PENDENTE_DIRETOR', 'APROVADO', 'RECUSADO', 'CANCELADO')),
  gestor_id     integer references usuarios (id),
  diretor_id    integer references usuarios (id),
  historico     jsonb not null default '[]',
  criado_por    integer references usuarios (id),
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  versao        integer not null default 1,
  check (fim >= inicio)
);
create index rh_pedidos_usuario on rh_pedidos (usuario_id, inicio);
create index rh_pedidos_estado on rh_pedidos (estado) where estado like 'PENDENTE%';

-- 7) Folha do mês: o RH gera, o Diretor aprova e o Financeiro recebe em Contas a pagar (um título por pessoa).
create table rh_folhas (
  id            integer generated always as identity primary key,
  mes           date not null check (extract(day from mes) = 1),
  estado        text not null default 'AGUARDANDO_DIRETOR' check (estado in ('AGUARDANDO_DIRETOR', 'APROVADA', 'RECUSADA')),
  aprovador_id  integer references usuarios (id),  -- vazio: o ADM aprova
  total         numeric(14, 2) not null,
  itens         jsonb not null default '[]',       -- [{ usuario_id, nome, vinculo, salario }]
  criado_por    integer references usuarios (id),
  criado_em     timestamptz not null default now(),
  decidido_por  integer references usuarios (id),
  decidido_em   timestamptz,
  motivo        text not null default '',
  versao        integer not null default 1
);
create unique index rh_folhas_mes on rh_folhas (mes) where estado <> 'RECUSADA';

-- O Financeiro passa a receber títulos de origem FOLHA.
alter table fin_titulos drop constraint if exists fin_titulos_origem_check;
alter table fin_titulos add constraint fin_titulos_origem_check
  check (origem in ('MANUAL', 'COMPRA', 'REEMBOLSO', 'MANUTENCAO', 'RECORRENCIA', 'CONTRATO', 'IMPORTACAO', 'NFE', 'FOLHA'));

-- 8) Segurança por linha. Salários: só o RH (e o ADM). O resto: quem está logado (as rotas decidem:
--    cada pessoa vê o que é seu; o RH vê todos).
alter table rh_funcionarios enable row level security;
alter table rh_salarios enable row level security;
alter table rh_jornadas enable row level security;
alter table rh_ponto enable row level security;
alter table rh_creditos enable row level security;
alter table rh_pedidos enable row level security;
alter table rh_folhas enable row level security;
create policy rh on rh_salarios for all to compras_app using (app_tem_area('rh')) with check (app_tem_area('rh'));
create policy logado on rh_funcionarios for all to compras_app using (app_logado()) with check (app_logado());
create policy logado on rh_jornadas for all to compras_app using (app_logado()) with check (app_logado());
create policy logado on rh_ponto for all to compras_app using (app_logado()) with check (app_logado());
create policy logado on rh_creditos for all to compras_app using (app_logado()) with check (app_logado());
create policy logado on rh_pedidos for all to compras_app using (app_logado()) with check (app_logado());
create policy logado on rh_folhas for all to compras_app using (app_logado()) with check (app_logado());

-- Comprovante do pedido (atestado, prova): o RH e o Gestor/Diretor do pedido abrem, além de quem enviou.
create policy ver_rh on documentos for select to compras_app using (
  entidade = 'rh_pedido' and (app_tem_area('rh') or exists (
    select 1 from rh_pedidos p where p.id = documentos.entidade_id and app_usuario() in (p.gestor_id, p.diretor_id)))
);

-- Ajustes do RH (ex.: quem aprova a folha do mês). O RH grava; quem está logado lê.
create table rh_config (
  chave          text primary key,
  valor          jsonb not null,
  atualizado_em  timestamptz not null default now(),
  atualizado_por integer references usuarios (id)
);
alter table rh_config enable row level security;
create policy ler on rh_config for select to compras_app using (app_logado());
create policy rh on rh_config for all to compras_app using (app_tem_area('rh')) with check (app_tem_area('rh'));
