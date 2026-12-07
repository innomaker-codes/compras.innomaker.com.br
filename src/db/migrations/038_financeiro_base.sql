-- Financeiro teste (simulação), base comum da expansão completa (docs/financeiro-erp.md):
-- configurações, perfis simulados, alçadas e aprovações, dimensões genéricas, condições e formas de
-- pagamento, parâmetros fiscais (desligados), integrações (sempre em modo simulado), arquivos da
-- simulação e trilha de auditoria imutável de todas as tabelas fin_*.
--
-- Convenção: tabelas fin_cfg_* são configuração (o "Zerar simulação" mantém); as demais fin_* são
-- dados da simulação (o "Zerar simulação" apaga). Uma fin_cfg_* só aponta para fin_contas (com
-- on delete set null) ou para outra fin_cfg_*.

-- ---------------- Configuração geral (chave → valor) ----------------
create table fin_cfg (
  chave         text primary key,
  valor         jsonb not null,
  atualizado_em timestamptz not null default now()
);
insert into fin_cfg (chave, valor) values
  ('bloqueio_operador', 'null'),          -- até esta data (inclusive) só Administrador lança
  ('bloqueio_todos', 'null'),             -- até esta data ninguém lança, nem Administrador
  ('conciliacao_tolerancia_dias', '3'),
  ('variacao_limite_pct', '10'),          -- Previsto x Realizado: destaca acima disto
  ('orcamento_acao_padrao', '"AVISAR"'),  -- IGNORAR, AVISAR ou BLOQUEAR
  ('saldo_minimo_alerta', '0');

-- ---------------- Perfil simulado de cada pessoa na simulação ----------------
-- Quem testa escolhe "agir como" um perfil para ver o que cada um pode. Sem linha = ADMINISTRADOR.
create table fin_cfg_perfis (
  usuario_id    integer primary key references usuarios (id),
  perfil        text not null check (perfil in ('ADMINISTRADOR', 'FINANCEIRO', 'APROVADOR', 'SOLICITANTE', 'CONSULTA')),
  atualizado_em timestamptz not null default now()
);

-- ---------------- Formas e condições de pagamento ----------------
create table fin_cfg_formas (
  codigo  text primary key,
  nome    text not null,
  ativo   boolean not null default true,
  ordem   integer not null default 0
);
insert into fin_cfg_formas (codigo, nome, ordem) values
  ('BOLETO', 'Boleto', 1), ('PIX', 'PIX', 2), ('TED', 'TED', 3), ('CARTAO', 'Cartão', 4),
  ('DEBITO_AUTOMATICO', 'Débito automático', 5), ('DINHEIRO', 'Dinheiro', 6);

create table fin_cfg_condicoes (
  id      integer generated always as identity primary key,
  nome    text not null unique,
  dias    integer[] not null check (cardinality(dias) between 1 and 24),  -- dias após a emissão, uma parcela por item
  ativo   boolean not null default true,
  versao  integer not null default 1
);
insert into fin_cfg_condicoes (nome, dias) values
  ('À vista', '{0}'), ('30 dias', '{30}'), ('30/60', '{30,60}'), ('30/60/90', '{30,60,90}');

-- ---------------- Dimensões genéricas (além de área e projeto) ----------------
create table fin_cfg_dimensoes (
  id      integer generated always as identity primary key,
  codigo  text not null unique check (codigo ~ '^[a-z][a-z0-9_]{1,30}$'),
  nome    text not null,
  ativo   boolean not null default true,
  versao  integer not null default 1
);
create table fin_cfg_dimensao_valores (
  id           integer generated always as identity primary key,
  dimensao_id  integer not null references fin_cfg_dimensoes (id),
  nome         text not null,
  ativo        boolean not null default true,
  unique (dimensao_id, nome)
);
-- Valores das dimensões extras: {"contrato": 3, "unidade": 7} (ids de fin_cfg_dimensao_valores).
alter table fin_titulo_rateios add column dimensoes jsonb not null default '{}';
alter table fin_lancamento_linhas add column dimensoes jsonb not null default '{}';

-- ---------------- Alçadas de aprovação ----------------
create table fin_cfg_alcadas (
  id         integer generated always as identity primary key,
  tipo       text not null check (tipo in ('PAGAMENTO', 'COMPRA', 'REEMBOLSO')),
  conta_id   integer references fin_contas (id) on delete set null,   -- vazio = qualquer conta
  valor_min  numeric(14, 2) not null check (valor_min >= 0),
  ativo      boolean not null default true,
  versao     integer not null default 1
);

-- ---------------- Parâmetros fiscais (desligados até o contador validar) ----------------
create table fin_cfg_tributos (
  id           integer primary key default 1 check (id = 1),
  ativo        boolean not null default false,
  regime       text not null default '' check (regime in ('', 'SIMPLES', 'PRESUMIDO', 'REAL', 'MEI')),
  municipio    text not null default '',
  aliquotas    jsonb not null default '{}',   -- {"ISS": 5, "PIS": 0.65, ...} em %
  retencoes    jsonb not null default '{}',   -- {"IRRF": 1.5, "INSS": 11, ...} em %
  observacoes  text not null default '',
  versao       integer not null default 1
);
insert into fin_cfg_tributos (id) values (1);

-- ---------------- Integrações externas (na simulação, nunca chamam fora) ----------------
create table fin_cfg_integracoes (
  codigo        text primary key,
  nome          text not null,
  ativo         boolean not null default false,
  credenciais   jsonb not null default '{}',   -- guardado só para o formato; na simulação nada é enviado
  observacoes   text not null default '',
  atualizado_em timestamptz not null default now()
);
insert into fin_cfg_integracoes (codigo, nome) values
  ('BOLETO', 'Boleto (banco ou intermediador)'), ('PIX', 'Cobrança PIX (QR Code dinâmico)'),
  ('WHATSAPP', 'WhatsApp (provedor de API)'), ('EMAIL', 'E-mail de cobrança'),
  ('OPEN_FINANCE', 'Open Finance Brasil (agregador)'), ('CNAB', 'CNAB 240 (remessa e retorno)'),
  ('WEBHOOKS', 'Webhooks e API para outros sistemas');

-- ---------------- Aprovações (caixa de entrada do aprovador) ----------------
create table fin_aprovacoes (
  id             integer generated always as identity primary key,
  entidade       text not null,     -- fin_titulos (pagamento), sim_compra, sim_reembolso…
  entidade_id    integer not null,
  tipo           text not null check (tipo in ('PAGAMENTO', 'COMPRA', 'REEMBOLSO')),
  valor          numeric(14, 2) not null,
  descricao      text not null default '',
  status         text not null default 'PENDENTE' check (status in ('PENDENTE', 'APROVADO', 'RECUSADO')),
  aviso          text not null default '',   -- ex.: estouro de orçamento (ação AVISAR)
  solicitado_por integer references usuarios (id),
  decidido_por   integer references usuarios (id),
  decidido_em    timestamptz,
  justificativa  text not null default '',
  criado_em      timestamptz not null default now(),
  unique (entidade, entidade_id)
);

-- ---------------- Arquivos da simulação (anexos, comprovantes, extratos, XML) ----------------
create table fin_arquivos (
  id         integer generated always as identity primary key,
  nome       text not null,
  mime       text not null,
  tamanho    integer not null,
  sha256     text not null,
  conteudo   bytea not null,
  entidade   text not null default '',   -- fin_titulos, fin_baixas, fin_comprovantes…
  entidade_id integer,
  criado_por integer references usuarios (id),
  criado_em  timestamptz not null default now()
);
create index fin_arquivos_ent on fin_arquivos (entidade, entidade_id);
alter table fin_baixas drop constraint fin_baixas_comprovante_id_fkey;
alter table fin_baixas add constraint fin_baixas_comprovante_id_fkey foreign key (comprovante_id) references fin_arquivos (id);

-- ---------------- Trilha de auditoria (imutável) ----------------
create table fin_auditoria (
  id          bigint generated always as identity primary key,
  tabela      text not null,
  registro_id bigint,
  acao        text not null check (acao in ('INSERT', 'UPDATE', 'DELETE')),
  usuario_id  integer,
  em          timestamptz not null default now(),
  antes       jsonb,
  depois      jsonb
);
create index fin_auditoria_reg on fin_auditoria (tabela, registro_id);

create function fin_registrar_auditoria() returns trigger language plpgsql as $$
declare v_id bigint; v_antes jsonb; v_depois jsonb;
begin
  if current_setting('fin.zerando', true) = 'on' then return null; end if;
  if tg_op <> 'INSERT' then v_antes := to_jsonb(old) - 'conteudo'; end if;
  if tg_op <> 'DELETE' then v_depois := to_jsonb(new) - 'conteudo'; end if;
  v_id := coalesce((v_depois ->> 'id'), (v_antes ->> 'id'))::bigint;
  insert into fin_auditoria (tabela, registro_id, acao, usuario_id, antes, depois)
    values (tg_table_name, v_id, tg_op, nullif(current_setting('app.usuario_id', true), '')::integer, v_antes, v_depois);
  return null;
end $$;

-- Liga a auditoria numa tabela. As migrações seguintes chamam isto para cada tabela fin_* nova.
create function fin_auditar_tabela(p_tabela text) returns void language plpgsql as $$
begin
  execute format('create trigger %I after insert or update or delete on %I for each row execute function fin_registrar_auditoria()',
    p_tabela || '_auditoria', p_tabela);
end $$;

select fin_auditar_tabela(t) from unnest(array[
  'fin_contas', 'fin_contas_bancarias', 'fin_pessoas', 'fin_centros', 'fin_recorrencias', 'fin_titulos', 'fin_titulo_rateios',
  'fin_transferencias', 'fin_baixas', 'fin_baixa_itens', 'fin_alocacoes', 'fin_movimentos', 'fin_lancamentos',
  'fin_cfg', 'fin_cfg_perfis', 'fin_cfg_condicoes', 'fin_cfg_dimensoes', 'fin_cfg_dimensao_valores', 'fin_cfg_alcadas',
  'fin_cfg_tributos', 'fin_cfg_integracoes', 'fin_aprovacoes', 'fin_arquivos']) as t;

create trigger fin_auditoria_imutavel before update or delete on fin_auditoria
  for each row execute function fin_razao_imutavel();

-- ---------------- Pessoas: dados bancários e padrões ----------------
alter table fin_pessoas
  add column banco text not null default '',
  add column agencia text not null default '',
  add column conta text not null default '',
  add column condicao_id integer references fin_cfg_condicoes (id),
  add column conta_padrao_id integer references fin_contas (id),
  add column centro_padrao_id integer references fin_centros (id),
  add column projeto_padrao_id integer references fin_centros (id);

-- Área padrão do projeto (premissa P7): lançamento num projeto sem área usa esta.
alter table fin_centros add column area_padrao_id integer references fin_centros (id);

-- ---------------- Acesso: só Financeiro teste (e ADM) ----------------
do $$
declare t text;
begin
  foreach t in array array['fin_cfg', 'fin_cfg_perfis', 'fin_cfg_formas', 'fin_cfg_condicoes', 'fin_cfg_dimensoes', 'fin_cfg_dimensao_valores',
    'fin_cfg_alcadas', 'fin_cfg_tributos', 'fin_cfg_integracoes', 'fin_aprovacoes', 'fin_arquivos', 'fin_auditoria'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy financeiro on %I for all to compras_app using (app_tem_area('teste_financeiro')) with check (app_tem_area('teste_financeiro'))$p$, t);
  end loop;
end $$;

-- ---------------- Compromissos (compras aprovadas ainda não faturadas) ----------------
-- Gravado pelo simulador de documentos (Compras); lido pelo fluxo projetado ("comprometido") e pelo orçamento.
create table fin_compromissos (
  id             integer generated always as identity primary key,
  origem         text not null,                  -- COMPRA, MANUTENCAO…
  origem_id      integer not null,
  chave          text not null unique,           -- idempotência
  descricao      text not null default '',
  fornecedor_id  integer references fin_pessoas (id),
  valor          numeric(14, 2) not null check (valor > 0),
  data_prevista  date not null,
  conta_id       integer references fin_contas (id),
  area_id        integer references fin_centros (id),
  projeto_id     integer references fin_centros (id),
  status         text not null default 'ABERTO' check (status in ('ABERTO', 'FATURADO', 'CANCELADO')),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now()
);
alter table fin_compromissos enable row level security;
create policy financeiro on fin_compromissos for all to compras_app using (app_tem_area('teste_financeiro')) with check (app_tem_area('teste_financeiro'));
select fin_auditar_tabela('fin_compromissos');
