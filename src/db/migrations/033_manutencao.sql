-- Módulo Manutenção (substitui o sistema em Google Apps Script). Ver docs/manutencao.md.
-- Equipamento = item do inventário passível de manutenção (uma linha por unidade, com QR próprio).

-- Equipamento principal (pai) e componentes (filhos). O filho que "impede o uso do principal"
-- deixa o pai indisponível enquanto estiver em manutenção ou inoperante.
alter table estoque_itens add column pai_id integer references estoque_itens (id);
alter table estoque_itens add column impede_pai boolean not null default false;
alter table estoque_itens add column situacao text not null default 'OPERACIONAL'
  check (situacao in ('OPERACIONAL', 'RESTRICAO', 'EM_MANUTENCAO', 'INOPERANTE', 'DESCARTADO'));
alter table estoque_itens add constraint estoque_pai_outro check (pai_id is null or pai_id <> id);
create index estoque_itens_pai on estoque_itens (pai_id) where pai_id is not null;

-- Planos preventivos: periodicidade só por tempo. 7 dias antes da próxima data o sistema abre a OM.
create table manutencao_planos (
  id             integer generated always as identity primary key,
  estoque_id     integer not null references estoque_itens (id),
  atividade      text not null,
  periodicidade  integer not null check (periodicidade between 1 and 3650),
  unidade        text not null check (unidade in ('DIAS', 'SEMANAS', 'MESES')),
  checklist      text not null default '',
  tempo_estimado numeric(8, 2) check (tempo_estimado is null or tempo_estimado >= 0),
  responsavel_id integer references usuarios (id),
  ultima         date,
  proxima        date not null,
  ativo          boolean not null default true,
  observacoes    text not null default '',
  criado_por     integer references usuarios (id),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  versao         integer not null default 1
);
create index manutencao_planos_estoque on manutencao_planos (estoque_id);

-- Ordem de manutenção (OM). Nasce Em análise; o gestor (Gerente do centro Manutenção) confirma a
-- prioridade e escolhe o técnico; depois Em andamento → Aguardando peça → Finalizada (ou Cancelada).
create table manutencoes (
  id                 integer generated always as identity primary key,
  codigo             text not null unique,
  estoque_id         integer not null references estoque_itens (id),
  tipo               text not null check (tipo in ('PREVENTIVA', 'CORRETIVA_EMERGENCIAL', 'CORRETIVA_PROGRAMADA', 'PREDITIVA', 'PROATIVA')),
  prioridade         text not null check (prioridade in ('BAIXA', 'MEDIA', 'ALTA', 'CRITICA')),
  identificacao      text not null check (identificacao in ('INSPECAO', 'USO', 'FALHA', 'PREVENTIVA_PROGRAMADA', 'EMPRESTIMO', 'OUTRO')),
  estado             text not null default 'EM_ANALISE'
                       check (estado in ('EM_ANALISE', 'EM_ANDAMENTO', 'AGUARDANDO_PECA', 'FINALIZADA', 'CANCELADA')),
  origem             text not null default 'SOLICITACAO' check (origem in ('SOLICITACAO', 'PREVENTIVA', 'EMPRESTIMO')),
  descricao          text not null,
  observacoes        text not null default '',
  pecas_sugeridas    text not null default '',
  situacao_anterior  text not null,
  situacao_informada text not null,
  situacao_final     text,
  solicitante_id     integer not null references usuarios (id),
  tecnico_id         integer references usuarios (id),
  plano_id           integer references manutencao_planos (id),
  devolucao_id       integer references emprestimo_lava_devolucoes (id),
  data_prevista      date,
  motivo_cancelamento text not null default '',
  conclusao          text not null default '',
  aguardando_desde   timestamptz not null default now(),
  iniciada_em        timestamptz,
  finalizada_em      timestamptz,
  criado_em          timestamptz not null default now(),
  atualizado_em      timestamptz not null default now(),
  versao             integer not null default 1
);
create index manutencoes_estoque on manutencoes (estoque_id);
create index manutencoes_abertas on manutencoes (estado) where estado not in ('FINALIZADA', 'CANCELADA');
-- Um plano preventivo tem no máximo uma OM aberta de cada vez.
create unique index manutencoes_plano_aberta on manutencoes (plano_id)
  where plano_id is not null and estado not in ('FINALIZADA', 'CANCELADA');

-- Registros de serviço da OM (um ou mais: cada ida do técnico ao equipamento).
create table manutencao_registros (
  id             integer generated always as identity primary key,
  manutencao_id  integer not null references manutencoes (id),
  tecnico_id     integer not null references usuarios (id),
  auxiliares     text not null default '',
  data           date not null,
  inicio         time,
  fim            time,
  horas          numeric(8, 2) not null default 0 check (horas >= 0),
  causa          text not null default '',
  servico        text not null,
  referencia     text not null default '',
  componentes    text not null default '',
  criado_por     integer not null references usuarios (id),
  criado_em      timestamptz not null default now()
);
create index manutencao_registros_om on manutencao_registros (manutencao_id);

-- Base de conhecimento (FAQ): por equipamento ou por categoria; pode nascer de uma OM finalizada.
create table manutencao_faq (
  id             integer generated always as identity primary key,
  estoque_id     integer references estoque_itens (id),
  categoria      text not null default '',
  problema       text not null,
  causa          text not null default '',
  solucao        text not null,
  manutencao_id  integer references manutencoes (id),
  ativo          boolean not null default true,
  criado_por     integer references usuarios (id),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  versao         integer not null default 1
);

-- Peças: compra (pedido ligado à OM, no centro Manutenção) ou baixa do estoque ligada à OM.
alter table pedidos add column manutencao_id integer references manutencoes (id);
create index pedidos_manutencao on pedidos (manutencao_id) where manutencao_id is not null;
alter table estoque_movimentos add column manutencao_id integer references manutencoes (id);

-- Leitura para quem está logado; a gravação é conferida pelo servidor (papéis da Manutenção).
alter table manutencao_planos enable row level security;
alter table manutencoes enable row level security;
alter table manutencao_registros enable row level security;
alter table manutencao_faq enable row level security;
create policy logado on manutencao_planos for all to compras_app using (app_logado()) with check (app_logado());
create policy logado on manutencoes for all to compras_app using (app_logado()) with check (app_logado());
create policy logado on manutencao_registros for all to compras_app using (app_logado()) with check (app_logado());
create policy logado on manutencao_faq for all to compras_app using (app_logado()) with check (app_logado());

-- Fotos e anexos da OM e do FAQ: qualquer pessoa logada vê (como as fotos do inventário).
drop policy ver on documentos;
create policy ver on documentos for select to compras_app using (
  enviado_por = app_usuario()
  or (entidade in ('estoque', 'manutencao', 'faq') and app_logado())
  or app_participa_documento(entidade, entidade_id)
  or app_tem_area('financeiro')
  or (app_tem_area('suprimentos', 'consulta', 'estoque')
      and not (entidade = 'pagamento' and exists (
        select 1 from pagamentos pg where pg.id = documentos.entidade_id and pg.reembolso_id is not null)))
);
