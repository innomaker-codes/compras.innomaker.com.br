-- Centros definidos para a importação SC. Executar com psql -v ON_ERROR_STOP=1.
-- Insere apenas o que falta; divergências abortam toda a transação.
begin;
select pg_advisory_xact_lock(20261112, 1);
create temporary table carga_centros_sc (tipo text, numero text, codigo text, nome text, ativo boolean) on commit drop;
insert into carga_centros_sc values
  ('PROJETO', '000', 'PRJ-000', 'Basal', true),
  ('PROJETO', '001', 'PRJ-001', 'Innoboat', true),
  ('PROJETO', '004', 'PRJ-004', 'LAVA', true),
  ('PROJETO', '016', 'PRJ-016', 'Marinha - USV', true),
  ('PROJETO', '019', 'PRJ-019', 'DGS VSNT_Marinha', true),
  ('PROJETO', '020', 'PRJ-020', 'Bicicleta FINEP Daniel', true),
  ('PROJETO', '021', 'PRJ-021', 'Vela F-Boat', true),
  ('PROJETO', '022', 'PRJ-022', 'Software ERP', true),
  ('PROJETO', '023', 'PRJ-023', 'UFRJ Painel Elétrico LAFAE', true),
  ('PROJETO', '024', 'PRJ-024', 'SAILWING-DHITEC', true),
  ('PROJETO', '029', 'PRJ-029', 'Adaptações Mesa André Belem', true),
  ('PROJETO', '100', 'PRJ-100', 'NAB', true),
  ('PROJETO', '101', 'PRJ-101', 'Adaptações da SABESP', true),
  ('PROJETO', '102', 'PRJ-102', 'Linave', true),
  ('PROJETO', '103', 'PRJ-103', 'Bike Innomaker', false),
  ('PROJETO', '104', 'PRJ-104', 'Innoboat V3', false),
  ('PROJETO', '105', 'PRJ-105', '(LAVA) Adaptações da SABESP', false),
  ('AREA', null, null, 'Operações', true),
  ('AREA', null, null, 'Manutenção', true),
  ('AREA', null, null, 'Operação', false),
  ('AREA', null, null, 'Marketing', true),
  ('AREA', null, null, 'Administração', true),
  ('AREA', null, null, 'Serviços', true),
  ('AREA', null, null, 'Teste Operacionais', true),
  ('AREA', null, null, 'Festas', true),
  ('AREA', null, null, 'Outros', true);

do $$
begin
  if exists (
    select 1 from carga_centros_sc s join centros_custo c
      on lower(c.nome) = lower(s.nome) or (s.codigo is not null and c.codigo = s.codigo)
    where c.tipo is distinct from s.tipo or c.numero is distinct from s.numero
      or c.codigo is distinct from s.codigo or lower(c.nome) <> lower(s.nome)
  ) then
    raise exception 'Centro existente com nome ou código divergente. Nada foi importado; conferir a configuração.';
  end if;
end $$;

with novos as (
  insert into centros_custo (tipo, numero, codigo, nome, ativo, etiqueta_obrigatoria)
  select s.tipo, s.numero, s.codigo, s.nome, s.ativo, s.tipo = 'PROJETO'
    from carga_centros_sc s
   where not exists (select 1 from centros_custo c where lower(c.nome) = lower(s.nome))
  returning *
)
insert into auditoria (entidade, entidade_id, rotulo, acao, motivo, depois)
select 'centro', id::text, coalesce(codigo || ' ', '') || nome,
       'Cadastro para importação SC', 'Numeração informada pelo usuário; números 100 a 105 atribuídos aos projetos legados restantes.', to_jsonb(novos)
  from novos;

select c.id, c.tipo, c.numero, c.codigo, c.nome, c.ativo
  from centros_custo c join carga_centros_sc s on lower(c.nome) = lower(s.nome)
 order by c.tipo desc, c.numero nulls last, c.nome;
commit;
