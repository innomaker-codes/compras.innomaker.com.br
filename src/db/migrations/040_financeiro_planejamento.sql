-- Financeiro teste (simulação) · Planejamento (docs/financeiro-erp.md, itens 5.6 e 5.8):
-- orçamento anual (conta × área × mês) e por projeto, controle de orçamento (Ignorar, Avisar ou
-- Bloquear) e situação dos projetos. Fluxo de caixa e Previsto x Realizado são calculados (não gravam).

-- ---------------- Orçamento ----------------
-- Uma linha por célula da grade (ano, mês, conta, área, projeto) para o orçamento-base (MANUAL, IMPORTACAO
-- ou COPIA: quem gravou por último), e linhas próprias para cada item da Lista prevista de compras
-- (LISTA_PREVISTA, chave do item). O valor do mês é a soma das linhas.
create table fin_orcamentos (
  id            integer generated always as identity primary key,
  ano           integer not null check (ano between 2000 and 2100),
  mes           integer not null check (mes between 1 and 12),
  conta_id      integer not null references fin_contas (id),
  area_id       integer references fin_centros (id),
  projeto_id    integer references fin_centros (id),
  valor         numeric(14, 2) not null check (valor >= 0),
  origem        text not null default 'MANUAL' check (origem in ('MANUAL', 'LISTA_PREVISTA', 'IMPORTACAO', 'COPIA')),
  origem_id     integer,
  chave         text not null unique,      -- cel:{ano}:{mes}:{conta}:{area|0}:{projeto|0} ou a chave do item da lista
  descricao     text not null default '',
  criado_por    integer references usuarios (id),
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  versao        integer not null default 1
);
create index fin_orcamentos_ano on fin_orcamentos (ano, mes, conta_id);
create index fin_orcamentos_projeto on fin_orcamentos (projeto_id) where projeto_id is not null;

-- ---------------- Controle de orçamento ----------------
-- Ação ao passar do orçado: na conta (vale para as contas dentro dela), no projeto ou na área.
-- Vazio = herda (conta-mãe) ou usa o padrão das Configurações (fin_cfg 'orcamento_acao_padrao').
alter table fin_contas add column orcamento_acao text check (orcamento_acao in ('IGNORAR', 'AVISAR', 'BLOQUEAR'));
alter table fin_centros add column orcamento_acao text check (orcamento_acao in ('IGNORAR', 'AVISAR', 'BLOQUEAR'));

-- Situação do projeto (vazio = em andamento).
alter table fin_centros add column situacao text check (situacao in ('PLANEJADO', 'EM_ANDAMENTO', 'SUSPENSO', 'CONCLUIDO', 'CANCELADO'));

-- Conta bancária que recebe a projeção do fluxo na visão por conta (vazio = a primeira conta corrente ativa).
insert into fin_cfg (chave, valor) values ('fluxo_conta_padrao', 'null') on conflict (chave) do nothing;

-- Consultas por competência, área e projeto (Previsto x Realizado, Projetos).
create index fin_plan_lancamentos_data on fin_lancamentos (data);
create index fin_plan_linhas_projeto on fin_lancamento_linhas (projeto_id) where projeto_id is not null;
create index fin_plan_linhas_area on fin_lancamento_linhas (area_id) where area_id is not null;

-- ---------------- Acesso: só Financeiro teste (e ADM) ----------------
alter table fin_orcamentos enable row level security;
create policy financeiro on fin_orcamentos for all to compras_app using (app_tem_area('teste_financeiro')) with check (app_tem_area('teste_financeiro'));
select fin_auditar_tabela('fin_orcamentos');
