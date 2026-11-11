-- Fase 1: base do sistema.
-- Regra geral: nenhuma tabela tem exclusão pelo sistema. Registros são desativados.
-- Toda tabela editável tem "versao" para impedir que uma pessoa sobrescreva a alteração de outra.

create table usuarios (
  id              integer generated always as identity primary key,
  email           text not null,
  nome            text not null default '',
  permissoes      text[] not null default '{solicitacao,minhas}',
  grupos          text[] not null default '{}',
  ativo           boolean not null default true,
  primeiro_acesso timestamptz,
  ultimo_acesso   timestamptz,
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  versao          integer not null default 1
);
create unique index usuarios_email_uk on usuarios (lower(email));

-- Centros de custo: projetos (com número e código PRJ-023) e áreas (Manutenção, Operação...).
create table centros_custo (
  id                   integer generated always as identity primary key,
  tipo                 text not null check (tipo in ('PROJETO', 'AREA')),
  numero               text,
  codigo               text,
  nome                 text not null,
  gerente_id           integer references usuarios (id),
  diretor_id           integer references usuarios (id),
  responsavel_id       integer references usuarios (id),
  etiqueta_obrigatoria boolean not null default false,
  numero_travado       boolean not null default false,
  ativo                boolean not null default true,
  criado_em            timestamptz not null default now(),
  atualizado_em        timestamptz not null default now(),
  versao               integer not null default 1,
  constraint centros_tipo_numero check (
    (tipo = 'PROJETO' and numero ~ '^[0-9]{3}$' and codigo = 'PRJ-' || numero)
    or (tipo = 'AREA' and numero is null and codigo is null)
  )
);
create unique index centros_nome_uk on centros_custo (lower(nome));
create unique index centros_codigo_uk on centros_custo (codigo) where codigo is not null;

create table locais (
  id            integer generated always as identity primary key,
  nome          text not null,
  descricao     text not null default '',
  ativo         boolean not null default true,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  versao        integer not null default 1
);
create unique index locais_nome_uk on locais (lower(nome));

create table fornecedores (
  id            integer generated always as identity primary key,
  nome          text not null,
  razao_social  text not null default '',
  documento     text not null default '',  -- só dígitos: CPF (11) ou CNPJ (14)
  email         text not null default '',
  telefone      text not null default '',
  contato       text not null default '',
  categorias    text not null default '',
  observacoes   text not null default '',
  ativo         boolean not null default true,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  versao        integer not null default 1
);
create unique index fornecedores_nome_uk on fornecedores (lower(nome));
create unique index fornecedores_doc_uk on fornecedores (documento) where documento <> '';

create table fornecedor_canais (
  id             integer generated always as identity primary key,
  fornecedor_id  integer not null references fornecedores (id),
  canal          text not null,
  vendedor       text not null default '',
  url            text not null default '',
  ativo          boolean not null default true,
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  versao         integer not null default 1
);
create unique index canais_uk on fornecedor_canais (fornecedor_id, lower(canal), lower(vendedor));

-- Listas editáveis pelo ADM (hoje fixas no código do Apps Script).
create table listas (
  id            integer generated always as identity primary key,
  tipo          text not null check (tipo in ('CATEGORIA', 'UNIDADE', 'CANAL')),
  valor         text not null,
  ordem         integer not null default 0,
  ativo         boolean not null default true,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  versao        integer not null default 1
);
create unique index listas_uk on listas (tipo, lower(valor));

create table configuracoes (
  chave          text primary key,
  valor          jsonb not null,
  atualizado_em  timestamptz not null default now(),
  atualizado_por integer references usuarios (id)
);

-- Auditoria: toda gravação registra quem, quando, o motivo e o que mudou. Não tem edição.
create table auditoria (
  id            integer generated always as identity primary key,
  data          timestamptz not null default now(),
  usuario_id    integer references usuarios (id),
  usuario_email text not null default '',
  usuario_nome  text not null default '',
  entidade      text not null,
  entidade_id   text not null,
  rotulo        text not null default '',  -- nome legível do registro (ex.: PRJ-023 Innoboat)
  acao          text not null,
  motivo        text not null default '',
  antes         jsonb,
  depois        jsonb
);
create index auditoria_entidade_idx on auditoria (entidade, entidade_id, data desc);
create index auditoria_data_idx on auditoria (data desc);

-- Operações já executadas: repetir um envio (duplo clique, falha de rede) não duplica nada.
create table operacoes (
  id         text primary key,
  usuario_id integer not null references usuarios (id),
  hash       text not null,
  status     integer not null,
  resposta   jsonb,
  criado_em  timestamptz not null default now()
);

-- Valores iniciais reais (vindos do código atual da Central).
insert into listas (tipo, valor, ordem) values
  ('CATEGORIA', 'Eletrônica', 1), ('CATEGORIA', 'Elétrica', 2), ('CATEGORIA', 'Mecânica', 3),
  ('CATEGORIA', 'Consumíveis', 4), ('CATEGORIA', 'Ferramentas', 5), ('CATEGORIA', 'Serviços', 6),
  ('CATEGORIA', 'Transporte', 7), ('CATEGORIA', 'Alimentação', 8), ('CATEGORIA', 'Outros', 9),
  ('UNIDADE', 'un', 1), ('UNIDADE', 'Caixa', 2), ('UNIDADE', 'Pacote', 3), ('UNIDADE', 'Kit', 4),
  ('UNIDADE', 'Rolo', 5), ('UNIDADE', 'Par', 6), ('UNIDADE', 'm', 7), ('UNIDADE', 'kg', 8),
  ('UNIDADE', 'l', 9), ('UNIDADE', 'Serviço', 10),
  ('CANAL', 'Compra direta', 1), ('CANAL', 'Site próprio', 2), ('CANAL', 'Mercado Livre', 3),
  ('CANAL', 'Amazon', 4), ('CANAL', 'Shopee', 5), ('CANAL', 'AliExpress', 6), ('CANAL', 'WhatsApp', 7),
  ('CANAL', 'E-mail', 8), ('CANAL', 'Loja física', 9), ('CANAL', 'Outro', 10);

insert into configuracoes (chave, valor) values
  ('margem_dias_prazo', '2'),
  ('exigir_nfe_para_pagar', 'true'),
  ('email_suprimentos', '""'),
  ('lembrete_intervalo_dias', '2'),
  ('lembrete_maximo', '5'),
  ('lembrete_hora', '8'),
  ('inspecao_dispensa_categorias', '[]');
