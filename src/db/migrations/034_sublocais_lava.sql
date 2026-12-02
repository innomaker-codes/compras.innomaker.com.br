-- Sublocais (ex.: LAVA › Armário 2) e catálogo LAVA automático pelo local.
-- Qualquer local pode ter sublocais. O local marcado "LAVA" (e tudo dentro dele) define o que pode ser
-- emprestado: ativo ou equipamento técnico guardado ali fica no catálogo de empréstimos; saiu, deixa de ficar.

alter table locais add column pai_id integer references locais (id);
alter table locais add column lava boolean not null default false;      -- marcado no cadastro
alter table locais add column caminho text not null default '';         -- "LAVA › Armário 2" (calculado)
alter table locais add column na_lava boolean not null default false;   -- ele ou um local acima é LAVA (calculado)
alter table locais add constraint locais_pai_outro check (pai_id is null or pai_id <> id);
create index locais_pai on locais (pai_id) where pai_id is not null;

-- O nome só precisa ser único entre os irmãos (dois armários "Armário 1" em locais diferentes podem existir).
drop index locais_nome_uk;
create unique index locais_nome_uk on locais (coalesce(pai_id, 0), lower(nome));

update locais set lava = true where lower(trim(nome)) = 'lava';

-- Caminho e "está no LAVA" de todos os locais (a tabela é pequena). Limite de profundidade evita laço.
create or replace function recalcular_locais() returns void language plpgsql as $$
begin
  with recursive arvore as (
    select id, nome::text as caminho, lava as na_lava, 1 as nivel from locais where pai_id is null
    union all
    select l.id, a.caminho || ' › ' || l.nome, a.na_lava or l.lava, a.nivel + 1
      from locais l join arvore a on l.pai_id = a.id where a.nivel < 20
  )
  update locais set caminho = a.caminho, na_lava = a.na_lava
    from arvore a
   where locais.id = a.id and (locais.caminho is distinct from a.caminho or locais.na_lava is distinct from a.na_lava);
end $$;

-- Item novo ou que mudou de local: disponível para empréstimo se for ATI/TEC e estiver no LAVA.
create or replace function estoque_emprestavel_pelo_local() returns trigger language plpgsql as $$
begin
  -- Edição que regrava o mesmo local não muda nada.
  if tg_op = 'UPDATE' and new.local_id is not distinct from old.local_id and new.prefixo = old.prefixo then
    return new;
  end if;
  new.emprestavel_lava := new.prefixo in ('ATI', 'TEC')
    and coalesce((select na_lava from locais where id = new.local_id), false);
  return new;
end $$;
create trigger estoque_emprestavel_lava before insert or update of local_id, prefixo on estoque_itens
  for each row execute function estoque_emprestavel_pelo_local();

-- Local criado, renomeado, movido ou marcado/desmarcado como LAVA: recalcula a árvore e os itens dele
-- e dos sublocais.
create or replace function locais_mudaram() returns trigger language plpgsql as $$
begin
  perform recalcular_locais();
  if tg_op = 'UPDATE' and (new.pai_id is distinct from old.pai_id or new.lava is distinct from old.lava) then
    with recursive sub as (
      select id, 1 as nivel from locais where id = new.id
      union all
      select l.id, s.nivel + 1 from locais l join sub s on l.pai_id = s.id where s.nivel < 20
    )
    update estoque_itens e set emprestavel_lava = (e.prefixo in ('ATI', 'TEC') and l.na_lava)
      from locais l
     where l.id = e.local_id and e.local_id in (select id from sub)
       and e.emprestavel_lava is distinct from (e.prefixo in ('ATI', 'TEC') and l.na_lava);
  end if;
  return null;
end $$;
create trigger locais_arvore after insert or update of nome, pai_id, lava on locais
  for each row execute function locais_mudaram();

-- Só calcula os caminhos. Os itens que já existem não mudam aqui: a regra passa a valer quando o
-- item muda de local ou quando um local entra/sai do LAVA (assim o catálogo não esvazia no deploy,
-- antes de os armários serem colocados dentro do LAVA).
select recalcular_locais();
