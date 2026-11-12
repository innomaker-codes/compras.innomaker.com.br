-- Empréstimos temporários não são consumo/baixa de material do projeto.
alter table estoque_itens add column emprestavel_lava boolean not null default false;
alter table estoque_itens add constraint equipamento_emprestavel_lava check (not emprestavel_lava or prefixo in ('ATI', 'TEC'));

create table emprestimos_lava (
  id integer generated always as identity primary key,
  codigo text not null unique,
  usuario_id integer not null references usuarios(id),
  prazo_horas integer not null check (prazo_horas in (2, 6, 24, 72, 168)),
  prazo_em timestamptz not null,
  observacao text not null default '',
  devolvido_em timestamptz,
  aviso_prazo_enviado boolean not null default false,
  atraso_ultimo_aviso date,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  versao integer not null default 1
);
create index emprestimos_lava_pendentes on emprestimos_lava(usuario_id, prazo_em) where devolvido_em is null;

create table emprestimo_lava_itens (
  id integer generated always as identity primary key,
  emprestimo_id integer not null references emprestimos_lava(id),
  estoque_id integer not null references estoque_itens(id),
  quantidade numeric(14,3) not null check (quantidade > 0),
  devolvida numeric(14,3) not null default 0 check (devolvida >= 0 and devolvida <= quantidade),
  unique (emprestimo_id, estoque_id)
);
create index emprestimo_lava_itens_estoque on emprestimo_lava_itens(estoque_id);

create table emprestimo_lava_devolucoes (
  id integer generated always as identity primary key,
  item_id integer not null references emprestimo_lava_itens(id),
  usuario_id integer not null references usuarios(id),
  quantidade numeric(14,3) not null check (quantidade > 0),
  condicao text not null check (condicao in ('NORMAL', 'DANIFICADO', 'INCOMPLETO', 'MANUTENCAO')),
  quantidade_problema numeric(14,3) not null default 0 check (quantidade_problema >= 0 and quantidade_problema <= quantidade),
  descricao text not null default '',
  criado_em timestamptz not null default now(),
  check ((condicao = 'NORMAL' and quantidade_problema = 0) or (condicao <> 'NORMAL' and quantidade_problema > 0 and length(trim(descricao)) > 0))
);

create table emprestimo_lava_manutencoes (
  id integer generated always as identity primary key,
  estoque_id integer not null references estoque_itens(id),
  devolucao_id integer not null unique references emprestimo_lava_devolucoes(id),
  quantidade numeric(14,3) not null check (quantidade > 0),
  descricao text not null,
  concluida_em timestamptz,
  concluida_por integer references usuarios(id),
  solucao text not null default '',
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  versao integer not null default 1
);
create index emprestimo_lava_manutencoes_abertas on emprestimo_lava_manutencoes(estoque_id) where concluida_em is null;

insert into configuracoes (chave, valor) values ('emprestimos_lava_permitir_atraso', 'false'::jsonb) on conflict do nothing;
