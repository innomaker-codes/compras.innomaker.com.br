-- Financeiro teste (simulação) · documentos simulados que entram no financeiro (item 5.9 do escopo):
-- lista prevista de compras do projeto, compras (pedido → aprovação → compromisso → recebimento/NF),
-- estoque com custo médio, reembolsos, ordens de serviço de manutenção, NF-e/NFS-e lidas do XML,
-- tributo apurado manual, ativos e depreciação, importação da planilha atual e dados de exemplo.
--
-- Regra da simulação: nada vem dos módulos reais do site (Compras, Reembolsos, Manutenção, Estoque).
-- Estes documentos existem só aqui, para exercitar as mesmas regras de entrada no financeiro.
-- Todas são tabelas de dados: o "Zerar simulação" apaga.

-- ---------------- Lista prevista de compras do projeto (só orçamento, nunca título) ----------------
create table fin_sim_lista_prevista (
  id              integer generated always as identity primary key,
  projeto_id      integer not null references fin_centros (id),
  area_id         integer references fin_centros (id),
  descricao       text not null,
  conta_id        integer not null references fin_contas (id),
  quantidade      numeric(14, 3) not null check (quantidade > 0),
  valor_unitario  numeric(14, 4) not null check (valor_unitario >= 0),
  valor           numeric(14, 2) not null check (valor >= 0),
  mes             date not null check (extract(day from mes) = 1),   -- mês previsto da compra
  retirado_em     timestamptz,                                      -- saiu da lista: orçamento vai a zero
  criado_por      integer references usuarios (id),
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  versao          integer not null default 1
);

-- ---------------- Estoque simulado (custo médio ponderado) ----------------
create table fin_sim_produtos (
  id                integer generated always as identity primary key,
  codigo            text not null unique,
  nome              text not null,
  unidade           text not null default 'un',
  conta_estoque_id  integer not null references fin_contas (id),
  quantidade        numeric(14, 3) not null default 0 check (quantidade >= 0),
  valor_total       numeric(14, 2) not null default 0 check (valor_total >= 0),
  custo_medio       numeric(14, 4) not null default 0 check (custo_medio >= 0),
  ativo             boolean not null default true,
  criado_em         timestamptz not null default now(),
  atualizado_em     timestamptz not null default now(),
  versao            integer not null default 1,
  check (quantidade > 0 or valor_total = 0)
);

-- ---------------- Ativos e depreciação ----------------
create table fin_ativos (
  id                   integer generated always as identity primary key,
  codigo               text not null unique,
  nome                 text not null,
  descricao            text not null default '',
  data_aquisicao       date not null,
  valor_aquisicao      numeric(14, 2) not null check (valor_aquisicao > 0),
  valor_residual       numeric(14, 2) not null default 0 check (valor_residual >= 0),
  vida_util_meses      integer not null check (vida_util_meses between 1 and 600),
  inicio_depreciacao   date not null check (extract(day from inicio_depreciacao) = 1),
  conta_ativo_id       integer not null references fin_contas (id),
  conta_despesa_id     integer not null references fin_contas (id),
  conta_acumulada_id   integer not null references fin_contas (id),
  area_id              integer references fin_centros (id),
  projeto_id           integer references fin_centros (id),
  origem_aquisicao     text not null check (origem_aquisicao in ('TITULO', 'ABERTURA')),  -- TITULO: já está no razão pela compra/título
  titulo_id            integer references fin_titulos (id),
  criado_por           integer references usuarios (id),
  criado_em            timestamptz not null default now(),
  atualizado_em        timestamptz not null default now(),
  versao               integer not null default 1,
  check (valor_residual < valor_aquisicao)
);

create table fin_ativo_depreciacoes (
  id           integer generated always as identity primary key,
  ativo_id     integer not null references fin_ativos (id),
  competencia  date not null check (extract(day from competencia) = 1),
  valor        numeric(14, 2) not null check (valor > 0),
  chave        text not null unique,           -- deprec:{ativo}:{AAAA-MM} (depois de estorno: …:v2, :v3)
  estornada_em timestamptz,
  motivo_estorno text not null default '',
  criado_por   integer references usuarios (id),
  criado_em    timestamptz not null default now()
);
create unique index fin_ativo_deprec_mes on fin_ativo_depreciacoes (ativo_id, competencia) where estornada_em is null;

-- ---------------- Compras simuladas ----------------
create table fin_sim_compras (
  id                  integer generated always as identity primary key,
  codigo              text not null unique,
  fornecedor_id       integer not null references fin_pessoas (id),
  descricao           text not null,
  condicao_id         integer references fin_cfg_condicoes (id),
  forma               text not null default '',
  data_pedido         date not null,
  previsao_entrega    date not null,
  status              text not null default 'RASCUNHO'
                      check (status in ('RASCUNHO', 'AGUARDANDO_APROVACAO', 'APROVADO', 'RECUSADO', 'RECEBIDO', 'CANCELADO')),
  valor_total         numeric(14, 2) not null default 0,
  aviso_orcamento     text not null default '',
  copia_de            integer references fin_sim_compras (id),
  enviado_em          timestamptz,
  aprovado_em         timestamptz,
  nf_numero           text not null default '',
  nf_data             date,
  arquivo_id          integer references fin_arquivos (id),
  recebido_em         timestamptz,
  estornado_recebimento_em timestamptz,
  cancelado_em        timestamptz,
  motivo_cancelamento text not null default '',
  criado_por          integer references usuarios (id),
  criado_em           timestamptz not null default now(),
  atualizado_em       timestamptz not null default now(),
  versao              integer not null default 1
);

create table fin_sim_compra_itens (
  id              integer generated always as identity primary key,
  compra_id       integer not null references fin_sim_compras (id),
  descricao       text not null,
  quantidade      numeric(14, 3) not null check (quantidade > 0),
  valor_unitario  numeric(14, 4) not null check (valor_unitario >= 0),
  valor           numeric(14, 2) not null check (valor > 0),
  estocavel       boolean not null default false,
  produto_id      integer references fin_sim_produtos (id),
  conta_id        integer not null references fin_contas (id),   -- estocável: a conta de estoque do produto
  area_id         integer references fin_centros (id),
  projeto_id      integer references fin_centros (id),
  lista_item_id   integer references fin_sim_lista_prevista (id),
  check (estocavel = (produto_id is not null))
);
create index fin_sim_compra_itens_compra on fin_sim_compra_itens (compra_id);

-- ---------------- Ordens de serviço de manutenção simuladas ----------------
create table fin_sim_os (
  id                  integer generated always as identity primary key,
  codigo              text not null unique,
  descricao           text not null,
  fornecedor_id       integer references fin_pessoas (id),
  ativo_id            integer references fin_ativos (id),
  area_id             integer references fin_centros (id),
  projeto_id          integer references fin_centros (id),
  conta_id            integer not null references fin_contas (id),   -- serviço do fornecedor
  valor_servico       numeric(14, 2) not null default 0 check (valor_servico >= 0),
  condicao_id         integer references fin_cfg_condicoes (id),
  forma               text not null default '',
  status              text not null default 'ABERTA' check (status in ('ABERTA', 'CONCLUIDA', 'CANCELADA')),
  data_abertura       date not null,
  data_conclusao      date,
  nf_numero           text not null default '',
  concluida_em        timestamptz,
  cancelado_em        timestamptz,
  motivo_cancelamento text not null default '',
  criado_por          integer references usuarios (id),
  criado_em           timestamptz not null default now(),
  atualizado_em       timestamptz not null default now(),
  versao              integer not null default 1,
  check (valor_servico = 0 or fornecedor_id is not null)
);

-- ---------------- Movimentos de estoque ----------------
create table fin_sim_estoque_movimentos (
  id                integer generated always as identity primary key,
  produto_id        integer not null references fin_sim_produtos (id),
  tipo              text not null check (tipo in ('SALDO_INICIAL', 'ENTRADA', 'SAIDA', 'ESTORNO_ENTRADA', 'ESTORNO_SAIDA')),
  data              date not null,
  quantidade        numeric(14, 3) not null check (quantidade > 0),
  custo_unitario    numeric(14, 4) not null check (custo_unitario >= 0),
  valor             numeric(14, 2) not null check (valor >= 0),
  origem            text not null check (origem in ('COMPRA', 'MANUTENCAO', 'PROJETO', 'AREA', 'AJUSTE')),
  origem_id         integer,
  area_id           integer references fin_centros (id),
  projeto_id        integer references fin_centros (id),
  conta_custo_id    integer references fin_contas (id),     -- saída: para onde vai o custo
  estorno_de        integer unique references fin_sim_estoque_movimentos (id),
  chave             text not null unique,                    -- idempotência do evento
  quantidade_apos   numeric(14, 3) not null,
  valor_apos        numeric(14, 2) not null,
  custo_medio_apos  numeric(14, 4) not null,
  observacao        text not null default '',
  criado_por        integer references usuarios (id),
  criado_em         timestamptz not null default now()
);
create index fin_sim_estoque_mov_produto on fin_sim_estoque_movimentos (produto_id, id);

create table fin_sim_os_pecas (
  id            integer generated always as identity primary key,
  os_id         integer not null references fin_sim_os (id),
  produto_id    integer not null references fin_sim_produtos (id),
  quantidade    numeric(14, 3) not null check (quantidade > 0),
  movimento_id  integer references fin_sim_estoque_movimentos (id)
);
create index fin_sim_os_pecas_os on fin_sim_os_pecas (os_id);

-- ---------------- Reembolsos simulados ----------------
create table fin_sim_reembolsos (
  id                  integer generated always as identity primary key,
  codigo              text not null unique,
  colaborador_id      integer not null references fin_pessoas (id),
  descricao           text not null,
  data                date not null,           -- competência da despesa
  vencimento          date not null,           -- quando o colaborador recebe
  status              text not null default 'RASCUNHO'
                      check (status in ('RASCUNHO', 'AGUARDANDO_APROVACAO', 'APROVADO', 'RECUSADO', 'CANCELADO')),
  valor_total         numeric(14, 2) not null default 0,
  aviso_orcamento     text not null default '',
  copia_de            integer references fin_sim_reembolsos (id),
  enviado_em          timestamptz,
  aprovado_em         timestamptz,
  cancelado_em        timestamptz,
  motivo_cancelamento text not null default '',
  criado_por          integer references usuarios (id),
  criado_em           timestamptz not null default now(),
  atualizado_em       timestamptz not null default now(),
  versao              integer not null default 1
);

create table fin_sim_reembolso_despesas (
  id            integer generated always as identity primary key,
  reembolso_id  integer not null references fin_sim_reembolsos (id),
  data          date not null,
  descricao     text not null,
  conta_id      integer not null references fin_contas (id),
  area_id       integer references fin_centros (id),
  projeto_id    integer references fin_centros (id),
  valor         numeric(14, 2) not null check (valor > 0),
  arquivo_id    integer references fin_arquivos (id)
);
create index fin_sim_reembolso_desp on fin_sim_reembolso_despesas (reembolso_id);

-- ---------------- NF-e / NFS-e lidas do XML ----------------
create table fin_sim_nfe (
  id                  integer generated always as identity primary key,
  chave               text not null unique,            -- chave de acesso (NF-e) ou emitente + número (NFS-e)
  modelo              text not null check (modelo in ('NFE', 'NFSE')),
  numero              text not null default '',
  serie               text not null default '',
  emissao             date not null,
  emitente_documento  text not null default '',
  emitente_nome       text not null default '',
  fornecedor_id       integer not null references fin_pessoas (id),
  valor_documento     numeric(14, 2) not null,         -- total da nota
  valor_fornecedor    numeric(14, 2) not null,         -- o que se paga ao fornecedor (sem as retenções)
  retencoes           jsonb not null default '[]',     -- [{ tributo, valor }]
  duplicatas          jsonb not null default '[]',     -- [{ numero, vencimento, valor }]
  conta_id            integer not null references fin_contas (id),
  area_id             integer references fin_centros (id),
  projeto_id          integer references fin_centros (id),
  arquivo_id          integer references fin_arquivos (id),
  cancelada_em        timestamptz,
  motivo_cancelamento text not null default '',
  criado_por          integer references usuarios (id),
  criado_em           timestamptz not null default now()
);

-- ---------------- Tributo apurado (lançamento manual até os parâmetros fiscais valerem) ----------------
create table fin_sim_tributos (
  id           integer generated always as identity primary key,
  tributo      text not null,
  competencia  date not null check (extract(day from competencia) = 1),
  valor        numeric(14, 2) not null check (valor > 0),
  vencimento   date not null,
  conta_id     integer not null references fin_contas (id),
  titulo_id    integer references fin_titulos (id),
  observacoes  text not null default '',
  criado_por   integer references usuarios (id),
  criado_em    timestamptz not null default now()
);

-- ---------------- Importação da planilha atual e dados de exemplo ----------------
create table fin_sim_importacoes (
  id          integer generated always as identity primary key,
  tipo        text not null check (tipo in ('CLIENTES', 'FORNECEDORES', 'PAGAR', 'RECEBER', 'MOVIMENTOS', 'EXEMPLO')),
  nome        text not null default '',
  arquivo_id  integer references fin_arquivos (id),
  linhas      integer not null default 0,
  criados     integer not null default 0,
  ignorados   integer not null default 0,
  erros       jsonb not null default '[]',
  resumo      jsonb not null default '{}',
  criado_por  integer references usuarios (id),
  criado_em   timestamptz not null default now()
);

-- Cada linha importada: a chave (tipo + ID da planilha) garante que reimportar não duplica.
create table fin_sim_importacao_itens (
  id             integer generated always as identity primary key,
  importacao_id  integer not null references fin_sim_importacoes (id),
  chave          text not null unique,
  entidade       text not null,
  entidade_id    integer not null,
  criado_em      timestamptz not null default now()
);

-- ---------------- Acesso: só Financeiro teste (e ADM) · auditoria ----------------
do $$
declare t text;
begin
  foreach t in array array['fin_sim_lista_prevista', 'fin_sim_produtos', 'fin_ativos', 'fin_ativo_depreciacoes', 'fin_sim_compras',
    'fin_sim_compra_itens', 'fin_sim_os', 'fin_sim_estoque_movimentos', 'fin_sim_os_pecas', 'fin_sim_reembolsos',
    'fin_sim_reembolso_despesas', 'fin_sim_nfe', 'fin_sim_tributos', 'fin_sim_importacoes', 'fin_sim_importacao_itens'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy financeiro on %I for all to compras_app using (app_tem_area('teste_financeiro')) with check (app_tem_area('teste_financeiro'))$p$, t);
    perform fin_auditar_tabela(t);
  end loop;
end $$;
