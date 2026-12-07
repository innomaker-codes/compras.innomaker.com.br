-- A primeira versão da 037 já havia sido publicada antes do isolamento da
-- simulação. Execute a conversão antes da 038; instalações novas não precisam dela.
-- Preserve títulos, saldos, razão e cadastros reais. Copie apenas os cadastros
-- referenciados, com novos IDs por tipo para evitar colisões entre as origens.
do $compat$
declare
  fk record;
  pessoa record;
  novo_id integer;
  tipo_pessoa text;
  tabela text;
begin
  if to_regclass('public.fin_pessoas') is not null then return; end if;

  create table fin_pessoas (
    id integer generated always as identity primary key,
    tipo text not null check (tipo in ('FORNECEDOR', 'CLIENTE', 'COLABORADOR')),
    nome text not null,
    documento text not null default '', email text not null default '',
    telefone text not null default '', endereco text not null default '',
    pix text not null default '', observacoes text not null default '',
    ativo boolean not null default true,
    criado_em timestamptz not null default now(),
    atualizado_em timestamptz not null default now(),
    versao integer not null default 1
  );
  create table fin_centros (
    id integer generated always as identity primary key,
    tipo text not null check (tipo in ('AREA', 'PROJETO')),
    nome text not null,
    ativo boolean not null default true,
    criado_em timestamptz not null default now(),
    atualizado_em timestamptz not null default now(),
    versao integer not null default 1,
    unique (tipo, nome)
  );
  create temporary table fin_compat_ids (
    origem text, antigo integer, novo integer, primary key (origem, antigo)
  ) on commit drop;

  -- A conversão altera apenas os IDs de referência no razão, nunca os valores.
  alter table fin_lancamento_linhas disable trigger fin_linhas_imutavel;
  for fk in
    select c.conname, c.conrelid::regclass as tabela,
           c.confrelid::regclass::text as origem, a.attname as coluna
    from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.conrelid::regclass::text like 'fin_%'
      and c.confrelid in ('fornecedores'::regclass, 'clientes'::regclass,
                         'usuarios'::regclass, 'centros_custo'::regclass)
      and a.attname in ('fornecedor_id', 'cliente_id', 'usuario_id', 'area_id', 'projeto_id')
    order by c.conrelid, c.conname
  loop
    execute format('alter table %s drop constraint %I', fk.tabela, fk.conname);
    for pessoa in execute format(
      'select s.id, to_jsonb(s) as dados from %s s where s.id in (select %I from %s)',
      fk.origem, fk.coluna, fk.tabela)
    loop
      select novo into novo_id from fin_compat_ids where origem = fk.origem and antigo = pessoa.id;
      if novo_id is null then
        if fk.origem = 'centros_custo' then
          insert into fin_centros (tipo, nome, ativo)
            values (pessoa.dados->>'tipo', pessoa.dados->>'nome', (pessoa.dados->>'ativo')::boolean)
            returning id into novo_id;
        else
          tipo_pessoa := case fk.origem when 'fornecedores' then 'FORNECEDOR'
            when 'clientes' then 'CLIENTE' else 'COLABORADOR' end;
          insert into fin_pessoas (tipo, nome, documento, email, telefone, endereco, pix, observacoes, ativo)
            values (tipo_pessoa, pessoa.dados->>'nome', coalesce(pessoa.dados->>'documento', ''),
              coalesce(pessoa.dados->>'email', ''), coalesce(pessoa.dados->>'telefone', ''),
              coalesce(pessoa.dados->>'endereco', ''), coalesce(pessoa.dados->>'pix', ''),
              coalesce(pessoa.dados->>'observacoes', ''), (pessoa.dados->>'ativo')::boolean)
            returning id into novo_id;
        end if;
        insert into fin_compat_ids values (fk.origem, pessoa.id, novo_id);
      end if;
    end loop;
    -- Uma atualização por coluna evita remapear um ID novo que coincida com outro antigo.
    execute format('update %s t set %I = m.novo from fin_compat_ids m where m.origem = %L and t.%I = m.antigo',
      fk.tabela, fk.coluna, fk.origem, fk.coluna);
    if fk.coluna = 'usuario_id' then
      execute format('alter table %s rename column usuario_id to colaborador_id', fk.tabela);
      fk.coluna := 'colaborador_id';
    end if;
    execute format('alter table %s add constraint %I foreign key (%I) references %I (id)',
      fk.tabela, fk.conname, fk.coluna,
      case when fk.origem = 'centros_custo' then 'fin_centros' else 'fin_pessoas' end);
  end loop;
  alter table fin_lancamento_linhas enable trigger fin_linhas_imutavel;

  -- A 038 passa a usar arquivos próprios. Preserve a referência anterior em
  -- separado: IDs de documentos reais não são IDs de arquivos da simulação.
  alter table fin_baixas add column comprovante_legado_id integer references documentos (id);
  update fin_baixas set comprovante_legado_id = comprovante_id, comprovante_id = null
    where comprovante_id is not null;

  alter table fin_contas add column semente boolean not null default false;
  -- Contas originais são mantidas no reset da simulação, inclusive as já utilizadas.
  update fin_contas set semente = true;
  alter table fin_pessoas enable row level security;
  alter table fin_centros enable row level security;
  foreach tabela in array array['fin_contas', 'fin_contas_bancarias', 'fin_pessoas', 'fin_centros',
    'fin_recorrencias', 'fin_titulos', 'fin_titulo_rateios', 'fin_transferencias', 'fin_baixas',
    'fin_baixa_itens', 'fin_alocacoes', 'fin_movimentos', 'fin_lancamentos', 'fin_lancamento_linhas']
  loop
    execute format('drop policy if exists financeiro on %I', tabela);
    execute format('create policy financeiro on %I for all to compras_app using (app_tem_area(''teste_financeiro'')) with check (app_tem_area(''teste_financeiro''))', tabela);
  end loop;
end
$compat$;

create or replace function fin_razao_imutavel() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and current_setting('fin.zerando', true) = 'on' then return old; end if;
  raise exception 'O razão é imutável: corrija por estorno.';
end $$;
