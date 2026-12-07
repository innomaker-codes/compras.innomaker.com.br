-- Financeiro teste (simulação) · Relatórios: linhas da DRE gerencial configuráveis por fórmula
-- (padrão mis_builder da OCA). Cada linha tem um código e uma fórmula sobre contas e outras linhas:
--   S(3.1)  saldo das contas 3.1 e abaixo, no sentido natural da conta 3.1 (credora: C − D; devedora: D − C)
--   C(5)    créditos − débitos das contas 5 e abaixo        D(4.1)  débitos − créditos das contas 4.1 e abaixo
--   M(DO)   contas mapeadas para a linha DO no plano (campo "linha da DRE"), no sentido desta linha
--   L(RL)   valor de outra linha
-- com + − * / e parênteses. A DRE sai do razão por data de competência (data do lançamento).
-- É gerencial: não substitui a escrituração contábil.
--
-- Configuração (fin_cfg_*): o "Zerar simulação" mantém. "Restaurar padrão" (tela DRE) volta a estas linhas.

create table fin_cfg_dre_linhas (
  id            integer generated always as identity primary key,
  ordem         integer not null,
  codigo        text not null unique check (codigo ~ '^[A-Z][A-Z0-9_]{0,15}$'),
  nome          text not null,
  formula       text not null,
  sentido       text not null default 'C' check (sentido in ('C', 'D')),   -- usado por M(): C = créditos − débitos, D = débitos − créditos
  tipo          text not null default 'LINHA' check (tipo in ('LINHA', 'INDICADOR')),
  formato       text not null default 'MOEDA' check (formato in ('MOEDA', 'PERCENTUAL')),
  destaque      boolean not null default false,                              -- subtotal (= …), em negrito
  ativo         boolean not null default true,
  atualizado_em timestamptz not null default now(),
  versao        integer not null default 1
);

-- Estrutura mínima do item 5.7 do escopo. Mantenha igual a DRE_PADRAO em src/routes/fin-relatorios.js
-- (o teste test/fin-relatorios.test.js confere).
insert into fin_cfg_dre_linhas (ordem, codigo, nome, formula, sentido, tipo, formato, destaque) values
  (10,  'RB',     'Receita bruta (serviços e licenciamento)',            'M(RB)',                      'C', 'LINHA', 'MOEDA', false),
  (20,  'DED',    '(−) Deduções e tributos sobre a receita',             'M(DED)',                     'D', 'LINHA', 'MOEDA', false),
  (30,  'RL',     '= Receita líquida',                                   'L(RB) - L(DED)',             'C', 'LINHA', 'MOEDA', true),
  (40,  'CD',     '(−) Custos diretos dos projetos',                     'M(CD)',                      'D', 'LINHA', 'MOEDA', false),
  (50,  'MB',     '= Margem bruta (de contribuição)',                    'L(RL) - L(CD)',              'C', 'LINHA', 'MOEDA', true),
  (60,  'DO',     '(−) Despesas operacionais',                           'M(DO)',                      'D', 'LINHA', 'MOEDA', false),
  (70,  'EBITDA', '= EBITDA',                                            'L(MB) - L(DO)',              'C', 'LINHA', 'MOEDA', true),
  (80,  'DA',     '(−) Depreciação e amortização',                       'M(DA)',                      'D', 'LINHA', 'MOEDA', false),
  (90,  'RF',     '(+/−) Resultado financeiro',                          'M(RF)',                      'C', 'LINHA', 'MOEDA', false),
  (100, 'LAIR',   '= Resultado antes de IR/CSLL',                        'L(EBITDA) - L(DA) + L(RF)',  'C', 'LINHA', 'MOEDA', true),
  (110, 'IR',     '(−) IR/CSLL',                                         'M(IR)',                      'D', 'LINHA', 'MOEDA', false),
  (120, 'RLQ',    '= Resultado líquido',                                 'L(LAIR) - L(IR)',            'C', 'LINHA', 'MOEDA', true),
  (200, 'MBP',    'Margem bruta',                                        'L(MB) / L(RL) * 100',        'C', 'INDICADOR', 'PERCENTUAL', false),
  (210, 'EBP',    'Margem EBITDA',                                       'L(EBITDA) / L(RL) * 100',    'C', 'INDICADOR', 'PERCENTUAL', false),
  (220, 'MLP',    'Margem líquida',                                      'L(RLQ) / L(RL) * 100',       'C', 'INDICADOR', 'PERCENTUAL', false);

alter table fin_cfg_dre_linhas enable row level security;
create policy financeiro on fin_cfg_dre_linhas for all to compras_app
  using (app_tem_area('teste_financeiro')) with check (app_tem_area('teste_financeiro'));
select fin_auditar_tabela('fin_cfg_dre_linhas');

-- Relatórios por data de competência e por dimensão: índices que as consultas usam.
create index if not exists fin_lancamentos_data on fin_lancamentos (data);
create index if not exists fin_linhas_area on fin_lancamento_linhas (area_id);
create index if not exists fin_linhas_projeto on fin_lancamento_linhas (projeto_id);
