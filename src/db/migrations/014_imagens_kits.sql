-- Foto de cada item do inventário e kits de empréstimo LAVA.

-- Foto do item: um anexo (imagem) ligado ao item. Qualquer pessoa logada vê a foto, porque
-- ela aparece também no catálogo de empréstimos LAVA para quem vai retirar.
alter table estoque_itens add column imagem_id integer references documentos (id);

drop policy ver on documentos;
create policy ver on documentos for select to compras_app using (
  enviado_por = app_usuario()
  or (entidade = 'estoque' and app_logado())
  or app_participa_documento(entidade, entidade_id)
  or app_tem_area('financeiro')
  or (app_tem_area('suprimentos', 'consulta', 'estoque')
      and not (entidade = 'pagamento' and exists (
        select 1 from pagamentos pg where pg.id = documentos.entidade_id and pg.reembolso_id is not null)))
);

-- Kits: conjuntos de equipamentos montados pelo Estoque/Suprimentos. Quem vai retirar escolhe
-- o kit pronto em vez de marcar item por item.
create table emprestimo_kits (
  id            integer generated always as identity primary key,
  nome          text not null,
  descricao     text not null default '',
  ativo         boolean not null default true,
  criado_por    integer references usuarios (id),
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  versao        integer not null default 1
);
create unique index emprestimo_kits_nome_uk on emprestimo_kits (lower(nome)) where ativo;

create table emprestimo_kit_itens (
  id         integer generated always as identity primary key,
  kit_id     integer not null references emprestimo_kits (id),
  estoque_id integer not null references estoque_itens (id),
  quantidade numeric(14, 3) not null check (quantidade > 0),
  unique (kit_id, estoque_id)
);

-- Empréstimo feito a partir de um kit guarda qual foi.
alter table emprestimos_lava add column kit_id integer references emprestimo_kits (id);

alter table emprestimo_kits enable row level security;
alter table emprestimo_kit_itens enable row level security;
create policy ler on emprestimo_kits for select to compras_app using (app_logado());
create policy gravar on emprestimo_kits for all to compras_app
  using (app_tem_area('estoque', 'suprimentos')) with check (app_tem_area('estoque', 'suprimentos'));
create policy ler on emprestimo_kit_itens for select to compras_app using (app_logado());
create policy gravar on emprestimo_kit_itens for all to compras_app
  using (app_tem_area('estoque', 'suprimentos')) with check (app_tem_area('estoque', 'suprimentos'));
