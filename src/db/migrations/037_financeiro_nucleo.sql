-- Financeiro ERP, fase 2A (docs/financeiro-erp.md): razão em partidas dobradas, plano de contas
-- hierárquico, contas bancárias com saldo inicial, clientes, títulos com rateio e parcelas, baixas
-- (parciais, em lote e adiantamentos), movimentos, transferências e recorrências.
-- Simulação isolada: só a seção Financeiro teste (ADM e grupo TesteFinanceiro) lê e grava aqui.
-- Nada de fora entra (fornecedores, colaboradores, áreas e projetos são cadastros próprios: fin_pessoas
-- e fin_centros) e nada daqui sai para o Financeiro real. Começa vazio; "Zerar simulação" limpa tudo.

-- ---------------- Plano de contas ----------------
create table fin_contas (
  id          integer generated always as identity primary key,
  codigo      text not null unique,
  nome        text not null,
  pai_id      integer references fin_contas (id),
  tipo        text not null check (tipo in ('ATIVO', 'PASSIVO', 'PL', 'RECEITA', 'DEDUCAO', 'CUSTO', 'DESPESA', 'FINANCEIRA', 'IR')),
  natureza    text not null check (natureza in ('D', 'C')),
  analitica   boolean not null default true,
  linha_dre   text not null default '',
  sistema     boolean not null default false,   -- usada pelas regras de lançamento: não pode ser desativada
  semente     boolean not null default false,   -- veio no plano inicial: "Zerar simulação" mantém
  ativo       boolean not null default true,
  criado_em   timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  versao      integer not null default 1
);

-- ---------------- Contas bancárias e caixas ----------------
create table fin_contas_bancarias (
  id                integer generated always as identity primary key,
  nome              text not null,
  tipo              text not null check (tipo in ('CORRENTE', 'POUPANCA', 'APLICACAO', 'CAIXA', 'CARTAO')),
  banco             text not null default '',
  agencia           text not null default '',
  numero            text not null default '',
  conta_contabil_id integer not null unique references fin_contas (id),
  abertura_data     date not null,
  saldo_inicial     numeric(14, 2) not null default 0,
  ativo             boolean not null default true,
  criado_em         timestamptz not null default now(),
  atualizado_em     timestamptz not null default now(),
  versao            integer not null default 1
);

-- ---------------- Pessoas da simulação: fornecedores, clientes e colaboradores ----------------
create table fin_pessoas (
  id            integer generated always as identity primary key,
  tipo          text not null check (tipo in ('FORNECEDOR', 'CLIENTE', 'COLABORADOR')),
  nome          text not null,
  documento     text not null default '',   -- só dígitos: CPF (11) ou CNPJ (14)
  email         text not null default '',
  telefone      text not null default '',
  endereco      text not null default '',
  pix           text not null default '',
  observacoes   text not null default '',
  ativo         boolean not null default true,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  versao        integer not null default 1
);

-- ---------------- Áreas e projetos da simulação (rateio) ----------------
create table fin_centros (
  id            integer generated always as identity primary key,
  tipo          text not null check (tipo in ('AREA', 'PROJETO')),
  nome          text not null,
  ativo         boolean not null default true,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  versao        integer not null default 1,
  unique (tipo, nome)
);

-- ---------------- Recorrências (aluguel, internet, licenças, contratos) ----------------
create table fin_recorrencias (
  id             integer generated always as identity primary key,
  tipo           text not null check (tipo in ('PAGAR', 'RECEBER')),
  descricao      text not null,
  fornecedor_id  integer references fin_pessoas (id),
  cliente_id     integer references fin_pessoas (id),
  valor          numeric(14, 2) not null check (valor > 0),
  conta_id       integer not null references fin_contas (id),
  area_id        integer references fin_centros (id),
  projeto_id     integer references fin_centros (id),
  forma          text not null default '',
  meses          integer not null default 1 check (meses between 1 and 12),
  dia            integer not null check (dia between 1 and 31),
  inicio         date not null,
  fim            date,
  ativo          boolean not null default true,
  criado_por     integer references usuarios (id),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  versao         integer not null default 1
);

-- ---------------- Títulos ----------------
create table fin_titulos (
  id              integer generated always as identity primary key,
  codigo          text not null unique,
  tipo            text not null check (tipo in ('PAGAR', 'RECEBER')),
  fornecedor_id   integer references fin_pessoas (id),
  cliente_id      integer references fin_pessoas (id),
  colaborador_id  integer references fin_pessoas (id),        -- reembolso a colaborador
  descricao       text not null,
  documento       text not null default '',
  emissao         date not null,
  competencia     date not null,
  vencimento      date not null,
  valor           numeric(14, 2) not null check (valor > 0),
  conta_id        integer not null references fin_contas (id),  -- despesa/custo (PAGAR) ou receita (RECEBER)
  forma           text not null default '',
  previsto        boolean not null default false,
  origem          text not null default 'MANUAL' check (origem in ('MANUAL', 'COMPRA', 'REEMBOLSO', 'MANUTENCAO', 'RECORRENCIA', 'CONTRATO', 'IMPORTACAO', 'NFE')),
  origem_id       integer,
  chave           text unique,                     -- idempotência das integrações e das recorrências
  grupo           text,                            -- parcelas do mesmo documento
  parcela         integer not null default 1,
  parcelas        integer not null default 1,
  recorrencia_id  integer references fin_recorrencias (id),
  renegociado_de  integer references fin_titulos (id),
  observacoes     text not null default '',
  cancelado_em    timestamptz,
  motivo_cancelamento text not null default '',
  criado_por      integer references usuarios (id),
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  versao          integer not null default 1,
  check ((fornecedor_id is not null)::int + (cliente_id is not null)::int + (colaborador_id is not null)::int <= 1),
  check (tipo = 'PAGAR' or cliente_id is not null or (fornecedor_id is null and colaborador_id is null))
);
create index fin_titulos_venc on fin_titulos (tipo, vencimento) where cancelado_em is null;

create table fin_titulo_rateios (
  id          integer generated always as identity primary key,
  titulo_id   integer not null references fin_titulos (id),
  area_id     integer references fin_centros (id),
  projeto_id  integer references fin_centros (id),
  valor       numeric(14, 2) not null check (valor > 0)
);
create index fin_titulo_rateios_titulo on fin_titulo_rateios (titulo_id);

-- ---------------- Transferências ----------------
create table fin_transferencias (
  id          integer generated always as identity primary key,
  origem_id   integer not null references fin_contas_bancarias (id),
  destino_id  integer not null references fin_contas_bancarias (id),
  data        date not null,
  valor       numeric(14, 2) not null check (valor > 0),
  descricao   text not null default '',
  estornada_em timestamptz,
  criado_por  integer references usuarios (id),
  criado_em   timestamptz not null default now(),
  check (origem_id <> destino_id)
);

-- ---------------- Baixas ----------------
create table fin_baixas (
  id                integer generated always as identity primary key,
  codigo            text not null unique,
  sentido           text not null check (sentido in ('PAGAMENTO', 'RECEBIMENTO')),
  data              date not null,
  conta_bancaria_id integer not null references fin_contas_bancarias (id),
  valor             numeric(14, 2) not null,        -- valor que passou pelo banco
  comprovante_id    integer references documentos (id),
  observacao        text not null default '',
  estornada_em      timestamptz,
  motivo_estorno    text not null default '',
  criado_por        integer references usuarios (id),
  criado_em         timestamptz not null default now()
);

create table fin_baixa_itens (
  id            integer generated always as identity primary key,
  baixa_id      integer not null references fin_baixas (id),
  titulo_id     integer references fin_titulos (id),   -- vazio = adiantamento (crédito em aberto)
  fornecedor_id integer references fin_pessoas (id),
  cliente_id    integer references fin_pessoas (id),
  colaborador_id integer references fin_pessoas (id),
  principal     numeric(14, 2) not null check (principal >= 0),
  juros         numeric(14, 2) not null default 0 check (juros >= 0),
  multa         numeric(14, 2) not null default 0 check (multa >= 0),
  desconto      numeric(14, 2) not null default 0 check (desconto >= 0),
  tarifa        numeric(14, 2) not null default 0 check (tarifa >= 0)
);
create index fin_baixa_itens_titulo on fin_baixa_itens (titulo_id);

-- Adiantamento consumido por um título.
create table fin_alocacoes (
  id             integer generated always as identity primary key,
  baixa_item_id  integer not null references fin_baixa_itens (id),
  titulo_id      integer not null references fin_titulos (id),
  valor          numeric(14, 2) not null check (valor > 0),
  data           date not null,
  estornada_em   timestamptz,
  criado_por     integer references usuarios (id),
  criado_em      timestamptz not null default now()
);

-- ---------------- Movimentos (caixa) ----------------
create table fin_movimentos (
  id                integer generated always as identity primary key,
  conta_bancaria_id integer not null references fin_contas_bancarias (id),
  data              date not null,
  valor             numeric(14, 2) not null check (valor <> 0),   -- + entrada / − saída
  tipo              text not null check (tipo in ('ABERTURA', 'BAIXA', 'AVULSO', 'TRANSFERENCIA', 'ESTORNO')),
  descricao         text not null default '',
  baixa_id          integer references fin_baixas (id),
  transferencia_id  integer references fin_transferencias (id),
  conta_id          integer references fin_contas (id),          -- contrapartida do avulso
  area_id           integer references fin_centros (id),
  projeto_id        integer references fin_centros (id),
  estorno_de        integer unique references fin_movimentos (id),
  criado_por        integer references usuarios (id),
  criado_em         timestamptz not null default now()
);
create index fin_movimentos_conta on fin_movimentos (conta_bancaria_id, data);

-- ---------------- Razão (imutável) ----------------
create table fin_lancamentos (
  id            integer generated always as identity primary key,
  data          date not null,
  evento        text not null,
  origem        text not null,           -- tabela de origem (fin_titulos, fin_baixas…)
  origem_id     integer,
  chave         text not null unique,    -- idempotência: o mesmo evento nunca lança duas vezes
  estorno_de    integer unique references fin_lancamentos (id),
  historico     text not null default '',
  criado_por    integer references usuarios (id),
  criado_em     timestamptz not null default now()
);

create table fin_lancamento_linhas (
  id                integer generated always as identity primary key,
  lancamento_id     integer not null references fin_lancamentos (id),
  conta_id          integer not null references fin_contas (id),
  debito            numeric(14, 2) not null default 0 check (debito >= 0),
  credito           numeric(14, 2) not null default 0 check (credito >= 0),
  area_id           integer references fin_centros (id),
  projeto_id        integer references fin_centros (id),
  conta_bancaria_id integer references fin_contas_bancarias (id),
  fornecedor_id     integer references fin_pessoas (id),
  cliente_id        integer references fin_pessoas (id),
  colaborador_id    integer references fin_pessoas (id),
  check ((debito > 0) <> (credito > 0))
);
create index fin_linhas_lanc on fin_lancamento_linhas (lancamento_id);
create index fin_linhas_conta on fin_lancamento_linhas (conta_id);

-- Nada no razão é alterado ou apagado: correção só por estorno.
create function fin_razao_imutavel() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and current_setting('fin.zerando', true) = 'on' then return old; end if;
  raise exception 'O razão é imutável: corrija por estorno.';
end $$;
create trigger fin_lancamentos_imutavel before update or delete on fin_lancamentos
  for each row execute function fin_razao_imutavel();
create trigger fin_linhas_imutavel before update or delete on fin_lancamento_linhas
  for each row execute function fin_razao_imutavel();

-- Todo lançamento fecha (débito = crédito) e só usa conta analítica. Conferido no fim da transação.
create function fin_confere_lancamento() returns trigger language plpgsql as $$
declare d numeric; c numeric; n integer; sint integer;
begin
  select coalesce(sum(debito), 0), coalesce(sum(credito), 0), count(*) into d, c, n
    from fin_lancamento_linhas where lancamento_id = new.lancamento_id;
  if n < 2 or d <> c then
    raise exception 'Lançamento % não fecha: débito % ≠ crédito %.', new.lancamento_id, d, c;
  end if;
  select count(*) into sint from fin_lancamento_linhas l join fin_contas k on k.id = l.conta_id
   where l.lancamento_id = new.lancamento_id and not k.analitica;
  if sint > 0 then raise exception 'Só conta analítica recebe lançamento.'; end if;
  return null;
end $$;
create constraint trigger fin_linhas_fecham after insert on fin_lancamento_linhas
  deferrable initially deferred for each row execute function fin_confere_lancamento();

-- Rateio do título soma o valor do título.
create function fin_confere_rateio() returns trigger language plpgsql as $$
declare v numeric; s numeric;
begin
  select valor into v from fin_titulos where id = new.titulo_id;
  select coalesce(sum(valor), 0) into s from fin_titulo_rateios where titulo_id = new.titulo_id;
  if s <> v then raise exception 'O rateio (%) precisa somar o valor do título (%).', s, v; end if;
  return null;
end $$;
create constraint trigger fin_rateio_soma after insert on fin_titulo_rateios
  deferrable initially deferred for each row execute function fin_confere_rateio();

-- ---------------- Acesso: só Financeiro teste (e ADM) ----------------
alter table fin_contas enable row level security;
alter table fin_contas_bancarias enable row level security;
alter table fin_pessoas enable row level security;
alter table fin_centros enable row level security;
alter table fin_recorrencias enable row level security;
alter table fin_titulos enable row level security;
alter table fin_titulo_rateios enable row level security;
alter table fin_transferencias enable row level security;
alter table fin_baixas enable row level security;
alter table fin_baixa_itens enable row level security;
alter table fin_alocacoes enable row level security;
alter table fin_movimentos enable row level security;
alter table fin_lancamentos enable row level security;
alter table fin_lancamento_linhas enable row level security;
create policy financeiro on fin_contas for all to compras_app using (app_tem_area('teste_financeiro')) with check (app_tem_area('teste_financeiro'));
create policy financeiro on fin_contas_bancarias for all to compras_app using (app_tem_area('teste_financeiro')) with check (app_tem_area('teste_financeiro'));
create policy financeiro on fin_pessoas for all to compras_app using (app_tem_area('teste_financeiro')) with check (app_tem_area('teste_financeiro'));
create policy financeiro on fin_centros for all to compras_app using (app_tem_area('teste_financeiro')) with check (app_tem_area('teste_financeiro'));
create policy financeiro on fin_recorrencias for all to compras_app using (app_tem_area('teste_financeiro')) with check (app_tem_area('teste_financeiro'));
create policy financeiro on fin_titulos for all to compras_app using (app_tem_area('teste_financeiro')) with check (app_tem_area('teste_financeiro'));
create policy financeiro on fin_titulo_rateios for all to compras_app using (app_tem_area('teste_financeiro')) with check (app_tem_area('teste_financeiro'));
create policy financeiro on fin_transferencias for all to compras_app using (app_tem_area('teste_financeiro')) with check (app_tem_area('teste_financeiro'));
create policy financeiro on fin_baixas for all to compras_app using (app_tem_area('teste_financeiro')) with check (app_tem_area('teste_financeiro'));
create policy financeiro on fin_baixa_itens for all to compras_app using (app_tem_area('teste_financeiro')) with check (app_tem_area('teste_financeiro'));
create policy financeiro on fin_alocacoes for all to compras_app using (app_tem_area('teste_financeiro')) with check (app_tem_area('teste_financeiro'));
create policy financeiro on fin_movimentos for all to compras_app using (app_tem_area('teste_financeiro')) with check (app_tem_area('teste_financeiro'));
create policy financeiro on fin_lancamentos for all to compras_app using (app_tem_area('teste_financeiro')) with check (app_tem_area('teste_financeiro'));
create policy financeiro on fin_lancamento_linhas for all to compras_app using (app_tem_area('teste_financeiro')) with check (app_tem_area('teste_financeiro'));

-- ---------------- Plano de contas inicial (docs/financeiro-erp.md, item 4) ----------------
insert into fin_contas (codigo, nome, tipo, natureza, analitica, linha_dre, sistema) values
  ('1', 'Ativo', 'ATIVO', 'D', false, '', true),
  ('1.1', 'Caixa e bancos', 'ATIVO', 'D', false, '', true),
  ('1.1.01', 'Caixas', 'ATIVO', 'D', false, '', true),
  ('1.1.02', 'Bancos', 'ATIVO', 'D', false, '', true),
  ('1.1.03', 'Aplicações', 'ATIVO', 'D', false, '', true),
  ('1.2', 'Clientes a receber', 'ATIVO', 'D', false, '', true),
  ('1.2.01', 'Clientes', 'ATIVO', 'D', true, '', true),
  ('1.3', 'Adiantamentos a fornecedores', 'ATIVO', 'D', false, '', true),
  ('1.3.01', 'Adiantamentos a fornecedores', 'ATIVO', 'D', true, '', true),
  ('1.4', 'Estoques', 'ATIVO', 'D', false, '', true),
  ('1.4.01', 'Materiais', 'ATIVO', 'D', true, '', true),
  ('1.5', 'Imobilizado', 'ATIVO', 'D', false, '', true),
  ('1.5.01', 'Equipamentos', 'ATIVO', 'D', true, '', true),
  ('1.5.09', '(−) Depreciação acumulada', 'ATIVO', 'C', true, '', true),
  ('2', 'Passivo e patrimônio líquido', 'PASSIVO', 'C', false, '', true),
  ('2.1', 'Fornecedores a pagar', 'PASSIVO', 'C', false, '', true),
  ('2.1.01', 'Fornecedores', 'PASSIVO', 'C', true, '', true),
  ('2.2', 'Reembolsos a pagar', 'PASSIVO', 'C', false, '', true),
  ('2.2.01', 'Colaboradores', 'PASSIVO', 'C', true, '', true),
  ('2.3', 'Obrigações trabalhistas', 'PASSIVO', 'C', false, '', true),
  ('2.3.01', 'Salários a pagar', 'PASSIVO', 'C', true, '', true),
  ('2.4', 'Tributos a recolher', 'PASSIVO', 'C', false, '', true),
  ('2.4.01', 'Tributos a recolher', 'PASSIVO', 'C', true, '', true),
  ('2.5', 'Adiantamentos de clientes', 'PASSIVO', 'C', false, '', true),
  ('2.5.01', 'Adiantamentos de clientes', 'PASSIVO', 'C', true, '', true),
  ('2.9', 'Patrimônio líquido gerencial', 'PL', 'C', false, '', true),
  ('2.9.01', 'Saldos de abertura', 'PL', 'C', true, '', true),
  ('2.9.02', 'Resultados acumulados', 'PL', 'C', true, '', true),
  ('3', 'Receitas', 'RECEITA', 'C', false, '', true),
  ('3.1', 'Receita de serviços', 'RECEITA', 'C', false, 'RB', true),
  ('3.1.01', 'Desenvolvimento', 'RECEITA', 'C', true, 'RB', false),
  ('3.1.02', 'Consultoria', 'RECEITA', 'C', true, 'RB', false),
  ('3.1.03', 'Suporte', 'RECEITA', 'C', true, 'RB', false),
  ('3.2', 'Receita de licenciamento', 'RECEITA', 'C', false, 'RB', true),
  ('3.2.01', 'Licenciamento', 'RECEITA', 'C', true, 'RB', false),
  ('3.9', '(−) Deduções da receita', 'DEDUCAO', 'D', false, 'DED', true),
  ('3.9.01', 'Tributos sobre receita', 'DEDUCAO', 'D', true, 'DED', false),
  ('3.9.02', 'Cancelamentos e abatimentos', 'DEDUCAO', 'D', true, 'DED', false),
  ('4', 'Custos e despesas', 'DESPESA', 'D', false, '', true),
  ('4.0', 'Custos diretos de projetos', 'CUSTO', 'D', false, 'CD', true),
  ('4.0.01', 'Materiais aplicados', 'CUSTO', 'D', true, 'CD', false),
  ('4.0.02', 'Terceiros em projetos', 'CUSTO', 'D', true, 'CD', false),
  ('4.0.03', 'Mão de obra alocada', 'CUSTO', 'D', true, 'CD', false),
  ('4.1', 'Pessoal', 'DESPESA', 'D', false, 'DO', true),
  ('4.1.01', 'Salários', 'DESPESA', 'D', true, 'DO', false),
  ('4.1.02', 'Encargos', 'DESPESA', 'D', true, 'DO', false),
  ('4.1.03', 'Benefícios', 'DESPESA', 'D', true, 'DO', false),
  ('4.2', 'Estrutura e ocupação', 'DESPESA', 'D', false, 'DO', true),
  ('4.2.01', 'Aluguel', 'DESPESA', 'D', true, 'DO', false),
  ('4.2.02', 'Energia', 'DESPESA', 'D', true, 'DO', false),
  ('4.2.03', 'Internet e telefone', 'DESPESA', 'D', true, 'DO', false),
  ('4.3', 'Tecnologia e sistemas', 'DESPESA', 'D', false, 'DO', true),
  ('4.3.01', 'Licenças de software', 'DESPESA', 'D', true, 'DO', false),
  ('4.4', 'Marketing e comercial', 'DESPESA', 'D', false, 'DO', true),
  ('4.4.01', 'Marketing e comercial', 'DESPESA', 'D', true, 'DO', false),
  ('4.5', 'Serviços terceirizados', 'DESPESA', 'D', false, 'DO', true),
  ('4.5.01', 'Serviços terceirizados', 'DESPESA', 'D', true, 'DO', false),
  ('4.6', 'Administrativas', 'DESPESA', 'D', false, 'DO', true),
  ('4.6.01', 'Material de escritório', 'DESPESA', 'D', true, 'DO', false),
  ('4.6.02', 'Viagens e deslocamentos', 'DESPESA', 'D', true, 'DO', false),
  ('4.7', 'Manutenção de equipamentos', 'DESPESA', 'D', false, 'DO', true),
  ('4.7.01', 'Peças', 'DESPESA', 'D', true, 'DO', false),
  ('4.7.02', 'Serviços de manutenção', 'DESPESA', 'D', true, 'DO', false),
  ('4.8', 'Depreciação e amortização', 'DESPESA', 'D', false, 'DA', true),
  ('4.8.01', 'Depreciação', 'DESPESA', 'D', true, 'DA', false),
  ('5', 'Resultado financeiro', 'FINANCEIRA', 'D', false, 'RF', true),
  ('5.1', 'Receitas financeiras', 'FINANCEIRA', 'C', false, 'RF', true),
  ('5.1.01', 'Rendimentos', 'FINANCEIRA', 'C', true, 'RF', true),
  ('5.1.02', 'Juros recebidos', 'FINANCEIRA', 'C', true, 'RF', true),
  ('5.1.03', 'Descontos obtidos', 'FINANCEIRA', 'C', true, 'RF', true),
  ('5.2', 'Despesas financeiras', 'FINANCEIRA', 'D', false, 'RF', true),
  ('5.2.01', 'Juros e multas', 'FINANCEIRA', 'D', true, 'RF', true),
  ('5.2.02', 'Tarifas bancárias', 'FINANCEIRA', 'D', true, 'RF', true),
  ('5.2.03', 'IOF', 'FINANCEIRA', 'D', true, 'RF', true),
  ('5.2.04', 'Descontos concedidos', 'FINANCEIRA', 'D', true, 'RF', true),
  ('6', 'IR e CSLL', 'IR', 'D', false, 'IR', true),
  ('6.1.01', 'IR e CSLL', 'IR', 'D', true, 'IR', true);
-- Pai de cada conta = o código sem o último segmento.
update fin_contas f set pai_id = p.id from fin_contas p
 where p.codigo = regexp_replace(f.codigo, '\.[^.]+$', '') and f.codigo like '%.%';
update fin_contas f set pai_id = (select id from fin_contas where codigo = '6') where codigo = '6.1.01';
update fin_contas set semente = true;
