-- Fases 2 a 6: Lista de Materiais, Compras, Financeiro, Estoque, avisos e indicadores.
-- Mesmas regras da fase 1: nada é apagado pelo sistema, toda tabela editável tem "versao".

-- ---------------------------------------------------------------------------
-- Canais de compra saem do sistema (decisão de 11/2026).
drop table if exists fornecedor_canais;
delete from listas where tipo = 'CANAL';
alter table listas drop constraint if exists listas_tipo_check;
alter table listas add constraint listas_tipo_check check (tipo in ('CATEGORIA', 'UNIDADE'));

-- Sigla da categoria (vai no ID do material: PRJ-023-ELE-NAC-001) e unidade fracionável (m, kg, l).
alter table listas add column sigla text not null default '';
alter table listas add column fracionavel boolean not null default false;

-- Fornecedor: um link do site no lugar dos canais.
alter table fornecedores add column site text not null default '';
update listas set sigla = case valor
  when 'Eletrônica' then 'ELN' when 'Elétrica' then 'ELE' when 'Mecânica' then 'MEC'
  when 'Consumíveis' then 'CSM' when 'Ferramentas' then 'FER' when 'Serviços' then 'SER'
  when 'Transporte' then 'TRA' when 'Alimentação' then 'ALI' else 'OUT' end
 where tipo = 'CATEGORIA';
update listas set fracionavel = true where tipo = 'UNIDADE' and valor in ('m', 'kg', 'l');

-- Contadores atômicos para códigos sequenciais (IDs de material, pedidos, estoque).
create table contadores (
  chave text primary key,
  valor integer not null
);

-- Rotinas agendadas: guarda a última execução para não repetir.
create table rotinas (
  nome             text primary key,
  ultima_execucao  timestamptz not null
);

-- ---------------------------------------------------------------------------
-- Anexos (comprovantes, notas fiscais, boletos, propostas). Arquivo fica na pasta do servidor.
create table documentos (
  id           integer generated always as identity primary key,
  entidade     text,           -- compra, cotacao, pagamento, reembolso, despesa
  entidade_id  integer,
  tipo         text not null check (tipo in ('NFE', 'COMPROVANTE', 'BOLETO', 'PROPOSTA', 'FOTO', 'OUTRO')),
  nome         text not null,
  mime         text not null,
  tamanho      integer not null,
  caminho      text not null,
  sha256       text not null,
  enviado_por  integer not null references usuarios (id),
  enviado_em   timestamptz not null default now(),
  ativo        boolean not null default true
);
create index documentos_entidade_idx on documentos (entidade, entidade_id);

-- Histórico de decisões: uma linha por decisão (quem, quando, etapa, resultado, motivo).
create table decisoes (
  id          integer generated always as identity primary key,
  entidade    text not null,   -- fechamento, item, reembolso
  entidade_id integer not null,
  etapa       text not null,
  resultado   text not null,
  motivo      text not null default '',
  destino     text not null default '',
  usuario_id  integer references usuarios (id),
  data        timestamptz not null default now()
);
create index decisoes_entidade_idx on decisoes (entidade, entidade_id, id);

-- ---------------------------------------------------------------------------
-- Lista de Materiais
create table materiais (
  id            integer generated always as identity primary key,
  centro_id     integer not null references centros_custo (id),
  lista         text not null check (lista in ('PREVISTA', 'NAO_PREVISTA')),
  codigo        text not null,
  importacao    text not null check (importacao in ('NAC', 'IMP')),
  categoria     text not null,
  nome          text not null,
  descricao     text not null default '',
  observacoes   text not null default '',
  link          text not null default '',
  subproduto    text not null default '',
  quantidade    numeric(14, 3) not null check (quantidade > 0),
  unidade       text not null,
  preco         numeric(14, 2) not null default 0 check (preco >= 0),
  frete         numeric(14, 2) not null default 0 check (frete >= 0),
  prioridade    text not null default 'MEDIA' check (prioridade in ('ALTA', 'MEDIA', 'BAIXA')),
  ativo         boolean not null default true,
  criado_por    integer references usuarios (id),
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  versao        integer not null default 1
);
create unique index materiais_codigo_uk on materiais (codigo);
create index materiais_centro_idx on materiais (centro_id, lista);

-- Fechamento da lista prevista: revisões V01, V02… com a foto dos itens no momento do envio.
create table fechamentos (
  id             integer generated always as identity primary key,
  centro_id      integer not null references centros_custo (id),
  revisao        integer not null,
  estado         text not null check (estado in ('AGUARDANDO_GERENTE', 'AGUARDANDO_DIRETOR', 'APROVADO', 'RECUSADO', 'CANCELADO')),
  total          numeric(14, 2) not null,
  enviado_por    integer references usuarios (id),
  enviado_em     timestamptz not null default now(),
  aguardando_desde timestamptz not null default now(),
  lembretes      integer not null default 0,
  decidido_em    timestamptz,
  atualizado_em  timestamptz not null default now(),
  versao         integer not null default 1,
  unique (centro_id, revisao)
);
create unique index fechamento_vigente_uk on fechamentos (centro_id)
  where estado in ('AGUARDANDO_GERENTE', 'AGUARDANDO_DIRETOR', 'APROVADO');

create table fechamento_itens (
  fechamento_id integer not null references fechamentos (id),
  material_id   integer not null references materiais (id),
  quantidade    numeric(14, 3) not null,
  preco         numeric(14, 2) not null,
  frete         numeric(14, 2) not null,
  total         numeric(14, 2) not null,
  primary key (fechamento_id, material_id)
);

-- ---------------------------------------------------------------------------
-- Compras
create table pedidos (
  id             integer generated always as identity primary key,
  codigo         text not null,
  centro_id      integer not null references centros_custo (id),
  origem         text not null check (origem in ('PROJETO', 'AREA')),
  solicitante_id integer not null references usuarios (id),
  observacoes    text not null default '',
  data_desejada  date,
  cancelado      boolean not null default false,
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  versao         integer not null default 1
);
create unique index pedidos_codigo_uk on pedidos (codigo);

create table pedido_itens (
  id               integer generated always as identity primary key,
  pedido_id        integer not null references pedidos (id),
  seq              integer not null,
  material_id      integer references materiais (id),
  item_origem_id   integer references pedido_itens (id),   -- recotação de unidades reprovadas
  centro_id        integer not null references centros_custo (id),
  tipo             text not null check (tipo in ('PREVISTO', 'PREVISTO_ACIMA', 'NAO_PREVISTO', 'AREA')),
  motivo_acima     text not null default '',
  categoria        text not null,
  nome             text not null,
  descricao        text not null default '',
  unidade          text not null,
  quantidade       numeric(14, 3) not null check (quantidade > 0),
  preco_estimado   numeric(14, 2) not null default 0,
  link_referencia  text not null default '',
  estado           text not null check (estado in ('RASCUNHO', 'AGUARDANDO_NECESSIDADE', 'AGUARDANDO_DIRETOR_NECESSIDADE',
                     'CORRECAO_SOLICITACAO', 'NAO_ENVIADO', 'NOVA_COTACAO', 'AGUARDANDO_GESTOR', 'AGUARDANDO_DIRETOR',
                     'APROVADO', 'RECUSADO', 'CANCELADO')),
  revisao          integer not null default 0,
  aguardando_desde timestamptz not null default now(),
  lembretes        integer not null default 0,
  criado_em        timestamptz not null default now(),
  atualizado_em    timestamptz not null default now(),
  versao           integer not null default 1,
  unique (pedido_id, seq)
);
create index pedido_itens_estado_idx on pedido_itens (estado);
-- Material já em pedido não entra em outro enquanto o primeiro estiver em andamento.
create unique index pedido_itens_material_uk on pedido_itens (material_id)
  where material_id is not null and estado not in ('RECUSADO', 'CANCELADO');

create table cotacoes (
  id              integer generated always as identity primary key,
  item_id         integer not null references pedido_itens (id),
  fornecedor_id   integer references fornecedores (id),
  fornecedor_nome text not null default '',
  origem          text not null default 'SUPRIMENTOS' check (origem in ('SOLICITANTE', 'SUPRIMENTOS')),
  unitario        numeric(14, 2) not null default 0 check (unitario >= 0),
  frete           numeric(14, 2) not null default 0 check (frete >= 0),
  desconto        numeric(14, 2) not null default 0 check (desconto >= 0),
  prazo_dias      integer,
  pagamento       text not null default '',
  validade        date,
  link            text not null default '',
  observacoes     text not null default '',
  escolhida       boolean not null default false,
  justificativa   text not null default '',
  ativo           boolean not null default true,
  criado_por      integer references usuarios (id),
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  versao          integer not null default 1
);
create index cotacoes_item_idx on cotacoes (item_id);
create unique index cotacao_escolhida_uk on cotacoes (item_id) where escolhida and ativo;

create table compras (
  id                    integer generated always as identity primary key,
  item_id               integer not null references pedido_itens (id),
  cotacao_id            integer references cotacoes (id),
  compra_anterior_id    integer references compras (id),
  fornecedor_id         integer references fornecedores (id),
  fornecedor_nome       text not null default '',
  quem_paga             text not null check (quem_paga in ('EMPRESA', 'FUNCIONARIO')),
  funcionario_id        integer references usuarios (id),
  quantidade            numeric(14, 3) not null check (quantidade > 0),
  quantidade_cancelada  numeric(14, 3) not null default 0,
  valor_total           numeric(14, 2) not null check (valor_total >= 0),
  valor_aprovado        numeric(14, 2) not null default 0,
  forma_pagamento       text not null check (forma_pagamento in ('PIX', 'BOLETO', 'CARTAO', 'TRANSFERENCIA', 'DINHEIRO')),
  numero_pedido_fornecedor text not null default '',
  data_compra           date not null,
  previsao_entrega      date,
  rastreio              text not null default '',
  transportadora        text not null default '',
  observacoes           text not null default '',
  situacao              text not null default 'COMPRADO'
                          check (situacao in ('COMPRADO', 'EM_TRANSPORTE', 'PARCIAL', 'AGUARDANDO_INSPECAO', 'ENTREGUE', 'CANCELADO')),
  pago_em               date,
  criado_por            integer references usuarios (id),
  criado_em             timestamptz not null default now(),
  atualizado_em         timestamptz not null default now(),
  versao                integer not null default 1
);
create unique index compras_item_ativa_uk on compras (item_id) where situacao <> 'CANCELADO';

create table devolucoes_fornecedor (
  id            integer generated always as identity primary key,
  compra_id     integer not null references compras (id),
  valor         numeric(14, 2) not null check (valor > 0),
  data          date not null,
  motivo        text not null,
  registrado_por integer references usuarios (id),
  criado_em     timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Reembolsos e pagamentos
create table reembolsos (
  id             integer generated always as identity primary key,
  codigo         text not null,
  centro_id      integer not null references centros_custo (id),
  solicitante_id integer not null references usuarios (id),
  favorecido_id  integer not null references usuarios (id),
  compra_id      integer references compras (id),
  estado         text not null check (estado in ('AGUARDANDO_APROVACAO', 'APROVADO', 'RECUSADO', 'PAGO', 'CANCELADO')),
  observacoes    text not null default '',
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  versao         integer not null default 1
);
create unique index reembolsos_codigo_uk on reembolsos (codigo);
-- Compra paga por funcionário gera reembolso uma única vez.
create unique index reembolsos_compra_uk on reembolsos (compra_id) where compra_id is not null;

create table reembolso_despesas (
  id            integer generated always as identity primary key,
  reembolso_id  integer not null references reembolsos (id),
  data          date not null,
  descricao     text not null,
  categoria     text not null default '',
  valor         numeric(14, 2) not null check (valor > 0),
  documento_id  integer references documentos (id)
);

create table pagamentos (
  id              integer generated always as identity primary key,
  compra_id       integer references compras (id),
  reembolso_id    integer references reembolsos (id),
  valor           numeric(14, 2) not null check (valor > 0),
  data            date not null,
  forma           text not null,
  comprovante_id  integer not null references documentos (id),
  anulado         boolean not null default false,
  motivo_anulacao text not null default '',
  registrado_por  integer references usuarios (id),
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  versao          integer not null default 1,
  check ((compra_id is null) <> (reembolso_id is null))
);

-- Voucher por projeto: saldo inicial + crédito mensal acumulado. Vigências novas não reescrevem o passado.
create table vouchers (
  centro_id     integer primary key references centros_custo (id),
  saldo_inicial numeric(14, 2) not null default 0,
  inicio        date not null,
  atualizado_em timestamptz not null default now(),
  versao        integer not null default 1
);
create table voucher_vigencias (
  id             integer generated always as identity primary key,
  centro_id      integer not null references vouchers (centro_id),
  inicio         date not null,
  credito_mensal numeric(14, 2) not null check (credito_mensal >= 0),
  criado_por     integer references usuarios (id),
  criado_em      timestamptz not null default now(),
  unique (centro_id, inicio)
);

-- ---------------------------------------------------------------------------
-- Recebimento, inspeção e estoque
create table recebimentos (
  id            integer generated always as identity primary key,
  compra_id     integer not null references compras (id),
  quantidade    numeric(14, 3) not null check (quantidade > 0),
  data          date not null,
  observacoes   text not null default '',
  registrado_por integer references usuarios (id),
  criado_em     timestamptz not null default now()
);

create table inspecoes (
  id             integer generated always as identity primary key,
  recebimento_id integer not null unique references recebimentos (id),
  estado         text not null default 'PENDENTE' check (estado in ('PENDENTE', 'CONCLUIDA')),
  dispensada     boolean not null default false,
  inspetor_id    integer references usuarios (id),
  aprovada       numeric(14, 3),
  reprovada      numeric(14, 3),
  tratativa      text check (tratativa in ('TROCA', 'DEVOLUCAO', 'RECOTACAO')),
  observacoes    text not null default '',
  concluida_por  integer references usuarios (id),
  concluida_em   timestamptz,
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  versao         integer not null default 1
);

create table estoque_itens (
  id              integer generated always as identity primary key,
  codigo          text not null,
  prefixo         text not null check (prefixo in ('ATI', 'TEC', 'CON')),
  curto           text not null,
  seq             integer not null,
  nome            text not null,
  descricao       text not null default '',
  categoria       text not null default '',
  unidade         text not null default 'un',
  manutencao      boolean not null default false,
  serie           text not null default '',
  local_id        integer references locais (id),
  centro_id       integer references centros_custo (id),        -- projeto a que se destina
  centro_origem_id integer references centros_custo (id),       -- quem comprou (evita contar duas vezes no realizado)
  inspecao_id     integer references inspecoes (id),
  unitario        numeric(14, 2) not null default 0,
  origem          text not null default 'AVULSA' check (origem in ('COMPRA', 'AVULSA', 'MIGRACAO')),
  observacoes     text not null default '',
  ativo           boolean not null default true,
  criado_por      integer references usuarios (id),
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  versao          integer not null default 1,
  unique (prefixo, curto, seq),
  check (prefixo <> 'TEC' or manutencao),
  check (prefixo <> 'CON' or not manutencao)
);
create unique index estoque_codigo_uk on estoque_itens (codigo);
-- Número de série nunca se repete entre itens do estoque.
create unique index estoque_serie_uk on estoque_itens (lower(serie)) where serie <> '';

create table estoque_movimentos (
  id          integer generated always as identity primary key,
  item_id     integer not null references estoque_itens (id),
  tipo        text not null check (tipo in ('ENTRADA', 'BAIXA', 'ESTORNO')),
  quantidade  numeric(14, 3) not null check (quantidade > 0),
  centro_id   integer references centros_custo (id),
  data        date not null,
  etiquetado  boolean not null default false,
  observacao  text not null default '',
  estorno_de  integer unique references estoque_movimentos (id),
  usuario_id  integer references usuarios (id),
  criado_em   timestamptz not null default now()
);
create index estoque_mov_item_idx on estoque_movimentos (item_id, id);

-- ---------------------------------------------------------------------------
-- Avisos: e-mails com fila (nunca desfaz um registro por falha de envio) e sino dentro do site.
create table fila_emails (
  id                integer generated always as identity primary key,
  para              text not null,
  assunto           text not null,
  texto             text not null,
  estado            text not null default 'PENDENTE' check (estado in ('PENDENTE', 'ENVIADO', 'ERRO', 'SIMULADO')),
  tentativas        integer not null default 0,
  proxima_tentativa timestamptz not null default now(),
  erro              text not null default '',
  criado_em         timestamptz not null default now(),
  enviado_em        timestamptz
);
create index fila_emails_pendentes_idx on fila_emails (proxima_tentativa) where estado = 'PENDENTE';

create table notificacoes (
  id         integer generated always as identity primary key,
  usuario_id integer not null references usuarios (id),
  titulo     text not null,
  texto      text not null default '',
  link       text not null default '',
  lida       boolean not null default false,
  criado_em  timestamptz not null default now()
);
create index notificacoes_usuario_idx on notificacoes (usuario_id, id desc);

insert into configuracoes (chave, valor) values
  ('pendencias_semanais', 'true')
on conflict do nothing;
