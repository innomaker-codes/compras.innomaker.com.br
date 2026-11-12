// Gera SQL revisável; nunca abre conexão com o banco.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export function centrosConfigurados(config) {
  const rows = [
    ...config.projetos.map(p => ({ ...p, tipo: 'PROJETO', codigo: `PRJ-${p.numero}` })),
    ...config.areas.map(a => ({ ...a, tipo: 'AREA', numero: null, codigo: null })),
  ];
  const names = new Set(), codes = new Set(), aliases = new Map();
  for (const r of rows) {
    const name = r.nome?.trim().toLowerCase();
    if (!name || names.has(name)) throw new Error(`Nome de centro vazio ou repetido: ${r.nome}`);
    names.add(name);
    if (r.tipo === 'PROJETO') {
      if (!/^\d{3}$/.test(r.numero) || codes.has(r.codigo)) throw new Error(`Número inválido ou repetido: ${r.numero}`);
      codes.add(r.codigo);
    }
    for (const alias of new Set([r.nome, ...(r.aliases || [])].map(s=>s.trim().toLowerCase()))) {
      if (aliases.has(alias) && aliases.get(alias) !== name) throw new Error(`Alias ambíguo: ${alias}`);
      aliases.set(alias, name);
    }
  }
  return rows;
}

export function gerarSqlCentros(config) {
  const rows = centrosConfigurados(config);
  const literal = v => v == null ? 'null' : `'${String(v).replaceAll("'", "''")}'`;
  const values = rows.map(r => `(${literal(r.tipo)}, ${literal(r.numero)}, ${literal(r.codigo)}, ${literal(r.nome)}, ${r.ativo !== false})`).join(',\n  ');
  return `-- Centros definidos para a importação SC. Executar com psql -v ON_ERROR_STOP=1.
-- Insere apenas o que falta; divergências abortam toda a transação.
begin;
select pg_advisory_xact_lock(20261112, 1);
create temporary table carga_centros_sc (tipo text, numero text, codigo text, nome text, ativo boolean) on commit drop;
insert into carga_centros_sc values
  ${values};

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
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = JSON.parse(fs.readFileSync(process.argv[2] || 'deploy/importacao/centros-sc.json', 'utf8'));
  const output = process.argv[3] || 'deploy/importacao/001-centros-sc.sql';
  fs.writeFileSync(output, gerarSqlCentros(config));
  console.log(`${output}: ${centrosConfigurados(config).length} centros preparados; nenhum banco alterado.`);
}
