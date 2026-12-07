-- Financeiro teste (simulação) · Bancos (docs/financeiro-erp.md, itens 5.4 e 5.5): extratos importados
-- (OFX e CSV), conciliação com o razão de caixa (fin_movimentos), regras automáticas, checkpoints de
-- saldo, fechamento da conciliação por conta e período, e caixa de entrada de comprovantes.
-- Nada daqui fala com banco de verdade: Open Finance fica só preparado (fin_cfg_integracoes OPEN_FINANCE).

-- ---------------- Modelos de leitura de CSV (configuração: o "Zerar simulação" mantém) ----------------
-- Colunas pelo nome do cabeçalho (sem diferenciar maiúsculas e acentos) ou pelo número (1 = primeira).
create table fin_cfg_csv_modelos (
  id             integer generated always as identity primary key,
  nome           text not null unique,
  separador      text not null default 'auto' check (separador in ('auto', ';', ',', 'tab', '|')),
  cabecalho      boolean not null default true,
  pular_linhas   integer not null default 0 check (pular_linhas between 0 and 50),
  formato_data   text not null default 'auto' check (formato_data in ('auto', 'DD/MM/AAAA', 'AAAA-MM-DD', 'MM/DD/AAAA', 'DD-MM-AAAA', 'DD.MM.AAAA')),
  col_data       text not null,
  col_descricao  text not null default '',
  col_valor      text not null default '',   -- valor com sinal (− = saída)
  col_credito    text not null default '',   -- ou: entradas e saídas em colunas separadas
  col_debito     text not null default '',
  col_sinal      text not null default '',   -- coluna com D/C (débito/crédito), quando o valor vem sem sinal
  col_documento  text not null default '',
  col_id         text not null default '',   -- identificador único da transação, quando o banco informa
  col_saldo      text not null default '',   -- saldo após a linha: vira checkpoint de saldo
  inverter_sinal boolean not null default false,
  ativo          boolean not null default true,
  versao         integer not null default 1,
  check (col_valor <> '' or col_credito <> '' or col_debito <> '')
);
insert into fin_cfg_csv_modelos (nome, col_data, col_descricao, col_valor, col_documento, col_saldo) values
  ('Genérico: Data, Descrição, Valor', 'Data', 'Descrição', 'Valor', 'Documento', 'Saldo');
insert into fin_cfg_csv_modelos (nome, col_data, col_descricao, col_credito, col_debito, col_documento, col_saldo) values
  ('Crédito e débito em colunas', 'Data', 'Histórico', 'Crédito', 'Débito', 'Documento', 'Saldo');

-- ---------------- Regras automáticas (gatilho → ação) ----------------
create table fin_regras (
  id                  integer generated always as identity primary key,
  nome                text not null,
  ativo               boolean not null default true,
  prioridade          integer not null default 100,         -- menor primeiro
  conta_bancaria_id   integer references fin_contas_bancarias (id),   -- vazio = todas as contas
  sentido             text not null default '' check (sentido in ('', 'ENTRADA', 'SAIDA')),
  texto               text not null default '',             -- a descrição contém (sem acentos e maiúsculas)
  valor_min           numeric(14, 2),                       -- faixa do valor absoluto
  valor_max           numeric(14, 2),
  acao_conta_id       integer references fin_contas (id),   -- lança nesta conta (tarifa, rendimento, IOF…)
  acao_area_id        integer references fin_centros (id),
  acao_projeto_id     integer references fin_centros (id),
  acao_descricao      text not null default '',             -- descrição do lançamento (vazio = a do extrato)
  acao_sugerir_titulo boolean not null default false,       -- procura título em aberto do mesmo valor
  criado_por          integer references usuarios (id),
  criado_em           timestamptz not null default now(),
  atualizado_em       timestamptz not null default now(),
  versao              integer not null default 1,
  check (texto <> '' or valor_min is not null or valor_max is not null or conta_bancaria_id is not null),
  check (acao_conta_id is not null or acao_sugerir_titulo),
  check (valor_min is null or valor_max is null or valor_min <= valor_max)
);

-- ---------------- Extratos importados ----------------
create table fin_extratos (
  id                integer generated always as identity primary key,
  conta_bancaria_id integer not null references fin_contas_bancarias (id),
  arquivo_id        integer references fin_arquivos (id),
  formato           text not null check (formato in ('OFX', 'CSV', 'OPEN_FINANCE')),
  modelo_id         integer references fin_cfg_csv_modelos (id) on delete set null,
  periodo_de        date,
  periodo_ate       date,
  saldo_final       numeric(14, 2),      -- saldo informado pelo banco (OFX LEDGERBAL ou coluna de saldo)
  saldo_data        date,
  conta_arquivo     text not null default '',   -- banco/agência/conta lidos do arquivo
  linhas            integer not null default 0,
  importadas        integer not null default 0,
  duplicadas        integer not null default 0,
  ignoradas         integer not null default 0,   -- sem data/valor ou em período de conciliação fechado
  criado_por        integer references usuarios (id),
  criado_em         timestamptz not null default now()
);

create table fin_extrato_itens (
  id                integer generated always as identity primary key,
  extrato_id        integer not null references fin_extratos (id),
  conta_bancaria_id integer not null references fin_contas_bancarias (id),
  data              date not null,
  valor             numeric(14, 2) not null check (valor <> 0),   -- + entrada / − saída
  descricao         text not null default '',
  documento         text not null default '',
  fitid             text,
  chave_dup         text not null,      -- fitid:… / id:… / hash:… (data+valor+descrição+ordem no arquivo)
  status            text not null default 'PENDENTE' check (status in ('PENDENTE', 'CONCILIADO', 'INVESTIGAR', 'IGNORADO')),
  regra_id          integer references fin_regras (id),
  observacao        text not null default '',
  atualizado_em     timestamptz not null default now(),
  versao            integer not null default 1,
  unique (conta_bancaria_id, chave_dup)
);
create index fin_extrato_itens_conta on fin_extrato_itens (conta_bancaria_id, data);

-- Casamento item do extrato ↔ movimento(s) do ERP. Um item pode casar com vários movimentos (a soma
-- fecha com o valor do banco); um movimento casa com um item só. Desfazer não apaga: marca desfeita_em.
create table fin_conciliacoes (
  id               integer generated always as identity primary key,
  extrato_item_id  integer not null references fin_extrato_itens (id),
  movimento_id     integer not null references fin_movimentos (id),
  tipo             text not null check (tipo in ('AUTO', 'MANUAL', 'LANCAMENTO', 'TITULO', 'REGRA', 'DIFERENCA')),
  criado_por       integer references usuarios (id),
  criado_em        timestamptz not null default now(),
  desfeita_em      timestamptz,
  desfeita_por     integer references usuarios (id),
  motivo_desfazer  text not null default ''
);
create unique index fin_conciliacoes_mov on fin_conciliacoes (movimento_id) where desfeita_em is null;
create index fin_conciliacoes_item on fin_conciliacoes (extrato_item_id);

-- ---------------- Checkpoints de saldo (o banco diz X nesta data) ----------------
create table fin_checkpoints (
  id                integer generated always as identity primary key,
  conta_bancaria_id integer not null references fin_contas_bancarias (id),
  data              date not null,
  saldo_banco       numeric(14, 2) not null,
  origem            text not null default 'MANUAL' check (origem in ('MANUAL', 'EXTRATO')),
  extrato_id        integer references fin_extratos (id),
  observacao        text not null default '',
  criado_por        integer references usuarios (id),
  criado_em         timestamptz not null default now()
);
create index fin_checkpoints_conta on fin_checkpoints (conta_bancaria_id, data);

-- ---------------- Fechamento da conciliação por conta e período ----------------
create table fin_conciliacao_fechamentos (
  id                integer generated always as identity primary key,
  conta_bancaria_id integer not null references fin_contas_bancarias (id),
  ate               date not null,
  saldo_banco       numeric(14, 2),
  saldo_erp         numeric(14, 2) not null,
  observacao        text not null default '',
  fechado_por       integer references usuarios (id),
  fechado_em        timestamptz not null default now(),
  reaberto_em       timestamptz,
  reaberto_por      integer references usuarios (id),
  motivo_reabertura text not null default ''
);
create index fin_fechamentos_conta on fin_conciliacao_fechamentos (conta_bancaria_id) where reaberto_em is null;

-- Conciliação fechada trava a conta até a data: nenhum movimento novo nessa data e nenhum estorno de
-- movimento conciliado dentro do período fechado (baixas, avulsos, transferências e saldo inicial).
create function fin_trava_conciliacao() returns trigger language plpgsql as $$
declare v_ate date; v_orig record; v_ate_orig date;
begin
  select max(ate) into v_ate from fin_conciliacao_fechamentos where conta_bancaria_id = new.conta_bancaria_id and reaberto_em is null;
  if v_ate is not null and new.data <= v_ate then
    raise exception 'A conciliação desta conta está fechada até %: nenhum movimento entra nessa data. Use uma data posterior ou peça ao Administrador para reabrir o fechamento.',
      to_char(v_ate, 'DD/MM/YYYY');
  end if;
  if new.estorno_de is not null then
    select m.id, m.data, m.conta_bancaria_id into v_orig from fin_movimentos m where m.id = new.estorno_de;
    select max(ate) into v_ate_orig from fin_conciliacao_fechamentos where conta_bancaria_id = v_orig.conta_bancaria_id and reaberto_em is null;
    if v_ate_orig is not null and v_orig.data <= v_ate_orig
       and exists (select 1 from fin_conciliacoes c where c.movimento_id = v_orig.id and c.desfeita_em is null) then
      raise exception 'Este movimento foi conciliado com o extrato num período fechado (até %): não pode ser estornado. Peça ao Administrador para reabrir o fechamento.',
        to_char(v_ate_orig, 'DD/MM/YYYY');
    end if;
  end if;
  return new;
end $$;
create trigger fin_movimentos_trava_conciliacao before insert on fin_movimentos
  for each row execute function fin_trava_conciliacao();

-- ---------------- Caixa de entrada de comprovantes ----------------
create table fin_comprovantes (
  id              integer generated always as identity primary key,
  arquivo_id      integer not null references fin_arquivos (id),
  descricao       text not null default '',
  valor           numeric(14, 2),
  data            date,
  favorecido      text not null default '',
  documento       text not null default '',   -- CPF/CNPJ lido do XML ou informado
  status          text not null default 'PENDENTE' check (status in ('PENDENTE', 'VINCULADO', 'DESCARTADO')),
  titulo_id       integer references fin_titulos (id),
  movimento_id    integer references fin_movimentos (id),
  vinculado_por   integer references usuarios (id),
  vinculado_em    timestamptz,
  motivo          text not null default '',   -- descarte ou desvínculo
  criado_por      integer references usuarios (id),
  criado_em       timestamptz not null default now(),
  versao          integer not null default 1,
  check (status <> 'VINCULADO' or titulo_id is not null or movimento_id is not null)
);

-- ---------------- Acesso: só Financeiro teste (e ADM); trilha de auditoria ----------------
do $$
declare t text;
begin
  foreach t in array array['fin_cfg_csv_modelos', 'fin_regras', 'fin_extratos', 'fin_extrato_itens', 'fin_conciliacoes',
    'fin_checkpoints', 'fin_conciliacao_fechamentos', 'fin_comprovantes'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy financeiro on %I for all to compras_app using (app_tem_area('teste_financeiro')) with check (app_tem_area('teste_financeiro'))$p$, t);
    perform fin_auditar_tabela(t);
  end loop;
end $$;
