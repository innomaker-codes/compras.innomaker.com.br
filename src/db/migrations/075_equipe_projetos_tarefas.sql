-- Decisões de 15/12/2026 (docs/engenharia.md, "Equipe do projeto e Tarefas").
-- 1) Equipe do projeto: o Gerente ou o Diretor do projeto (e o ADM) inclui funcionários sem precisar do grupo
--    do login. Quem está na equipe vê o que o grupo do projeto já via (lista de compras com os preços dos
--    materiais, cronograma e as próprias tarefas), sem teto, voucher, orçado, realizado nem Dashboard. Vale
--    também para o departamento com voucher, que aparece em Engenharia › Projetos como um projeto.
-- 2) Tarefa pessoal: a pessoa cria uma tarefa para si mesma. Só ela vê, e não há conferência.
-- 3) Checklist dentro da tarefa (do cronograma ou avulsa), com ordem.
-- Só acrescenta: nada que já existe é apagado.

create table centro_equipe (
  centro_id    integer not null references centros_custo (id) on delete cascade,
  usuario_id   integer not null references usuarios (id),
  incluido_por integer references usuarios (id),
  incluido_em  timestamptz not null default now(),
  primary key (centro_id, usuario_id)
);
create index centro_equipe_usuario on centro_equipe (usuario_id);

-- Tarefa pessoal: quem cria é quem faz. A regra antiga (responsável diferente de quem criou) passa a valer só
-- para as tarefas passadas a outra pessoa.
do $$
declare r record;
begin
  for r in select conname from pg_constraint
            where conrelid = 'tarefas'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%responsavel_id <> criado_por%'
  loop
    execute format('alter table tarefas drop constraint %I', r.conname);
  end loop;
end $$;
alter table tarefas add column pessoal boolean not null default false;
alter table tarefas add constraint tarefas_pessoal_ou_passada check (pessoal = (responsavel_id = criado_por));

create table tarefa_itens (
  id            integer generated always as identity primary key,
  eng_tarefa_id integer references eng_tarefas (id) on delete cascade,
  tarefa_id     integer references tarefas (id) on delete cascade,
  texto         text not null,
  feito         boolean not null default false,
  ordem         integer not null default 0,
  criado_por    integer not null references usuarios (id),
  criado_em     timestamptz not null default now(),
  feito_por     integer references usuarios (id),
  feito_em      timestamptz,
  check (num_nonnulls(eng_tarefa_id, tarefa_id) = 1)
);
create index tarefa_itens_eng on tarefa_itens (eng_tarefa_id);
create index tarefa_itens_avulsa on tarefa_itens (tarefa_id);

-- Segurança por linha: quem está logado (as rotas decidem quem vê e quem altera).
alter table centro_equipe enable row level security;
alter table tarefa_itens enable row level security;
create policy logado on centro_equipe for all to compras_app using (app_logado()) with check (app_logado());
create policy logado on tarefa_itens for all to compras_app using (app_logado()) with check (app_logado());
