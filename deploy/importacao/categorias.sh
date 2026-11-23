#!/bin/sh
# Revisa as categorias (as mesmas de Compras, Reembolso, Materiais e Estoque) e junta as repetidas.
#
# 1) Ver as categorias, quantas vezes cada uma é usada e quais parecem repetidas:
#      sh ~/apps/compras/deploy/importacao/categorias.sh
# 2) Juntar uma categoria repetida na certa (a primeira passa a ser a segunda):
#      sh ~/apps/compras/deploy/importacao/categorias.sh juntar "Consumivel" "Consumíveis"
#    Troca a categoria em materiais, itens de pedido, despesas de reembolso, estoque e na
#    configuração "Categorias sem inspeção"; a categoria antiga é desativada (não some do histórico).
#    Mostra o que vai mudar, pede confirmação e faz backup do banco antes de gravar.
#    Tudo numa transação só e registrado na auditoria.
set -eu
umask 077
cd "$HOME/apps/compras/deploy"
psql() { docker compose --env-file .env.producao exec -T db psql -U compras -d compras -v ON_ERROR_STOP=1 "$@"; }

# Chave de comparação: sem acento, minúscula e cada palavra no singular.
CHAVE="regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
  lower(translate(trim(v.valor), 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'aaaaaeeeeiiiiooooouuuucaaaaaeeeeiiiiooooouuuuc')),
  '([a-z]{2,})(oes|aes|aos)\M', '\1ao', 'g'), '([a-z]{2,})eis\M', '\1el', 'g'), '([a-z]{2,})ais\M', '\1al', 'g'),
  '([a-z]{2,})ois\M', '\1ol', 'g'), '([a-z]{2,})ns\M', '\1m', 'g'), '([a-z]{2,}[rz])es\M', '\1', 'g'),
  '([a-z]{3,}[a-rt-z])s\M', '\1', 'g')"

USOS="with v as (
  select valor from listas where tipo = 'CATEGORIA'
  union select categoria from materiais union select categoria from pedido_itens
  union select categoria from reembolso_despesas union select categoria from estoque_itens
), u as (
  select v.valor, $CHAVE as chave,
         (select case when l.ativo then 'ativa' else 'desativada' end from listas l where l.tipo = 'CATEGORIA' and lower(l.valor) = lower(v.valor) limit 1) as cadastro,
         (select count(*) from materiais x where x.categoria = v.valor) as materiais,
         (select count(*) from pedido_itens x where x.categoria = v.valor) as itens_pedido,
         (select count(*) from reembolso_despesas x where x.categoria = v.valor) as reembolso,
         (select count(*) from estoque_itens x where x.categoria = v.valor) as estoque
    from v where trim(v.valor) <> ''
)
select case when count(*) over (partition by chave) > 1 then 'REPETIDA?' else '' end as aviso,
       valor as categoria, coalesce(cadastro, 'fora do cadastro') as cadastro, materiais, itens_pedido, reembolso, estoque
  from u order by chave, valor"

if [ "${1:-}" != "juntar" ]; then
  echo "Categorias e onde são usadas (REPETIDA? = mesma palavra com outro acento, maiúscula ou plural):"
  psql -c "$USOS"
  echo
  echo "Para juntar: sh $0 juntar \"categoria que sai\" \"categoria que fica\""
  exit 0
fi

de="${2:-}"
para="${3:-}"
[ -n "$de" ] && [ -n "$para" ] || { echo "Uso: sh categorias.sh juntar \"categoria que sai\" \"categoria que fica\"" >&2; exit 1; }
[ "$de" != "$para" ] || { echo "As duas categorias são iguais." >&2; exit 1; }

fica=$(psql -At -v para="$para" <<'SQL'
select valor from listas where tipo = 'CATEGORIA' and ativo and lower(valor) = lower(:'para');
SQL
)
[ -n "$fica" ] || { echo "\"$para\" não é uma categoria ativa do cadastro. Confira o nome na lista acima." >&2; exit 1; }

echo "\"$de\" vai virar \"$fica\". Registros que mudam:"
psql -v de="$de" -v para="$fica" <<'SQL'
select (select count(*) from materiais where categoria = :'de') as materiais,
       (select count(*) from pedido_itens where categoria = :'de') as itens_pedido,
       (select count(*) from reembolso_despesas where categoria = :'de') as reembolso,
       (select count(*) from estoque_itens where categoria = :'de') as estoque,
       (select count(*) from listas where tipo = 'CATEGORIA' and valor = :'de' and ativo) as cadastro_desativado;
SQL
printf 'Confirmar? Digite SIM: '
read -r resp
[ "$resp" = "SIM" ] || { echo "Nada foi alterado."; exit 0; }

pasta="$HOME/backups/compras"
mkdir -p "$pasta"
backup="$pasta/antes-de-juntar-categoria-$(TZ=America/Sao_Paulo date +%Y%m%d-%H%M%S).dump"
docker compose --env-file .env.producao exec -T db pg_dump -U compras -d compras -Fc > "$backup"
test -s "$backup" || { echo "O backup saiu vazio. Nada foi alterado." >&2; exit 1; }
echo "Backup em $backup"

psql -v de="$de" -v para="$fica" <<'SQL'
begin;
create temp table contagem as
select (select count(*) from materiais where categoria = :'de') as materiais,
       (select count(*) from pedido_itens where categoria = :'de') as itens_pedido,
       (select count(*) from reembolso_despesas where categoria = :'de') as reembolso,
       (select count(*) from estoque_itens where categoria = :'de') as estoque;
update materiais set categoria = :'para', atualizado_em = now(), versao = versao + 1 where categoria = :'de';
update pedido_itens set categoria = :'para', atualizado_em = now(), versao = versao + 1 where categoria = :'de';
update reembolso_despesas set categoria = :'para' where categoria = :'de';
update estoque_itens set categoria = :'para', atualizado_em = now(), versao = versao + 1 where categoria = :'de';
-- "Categorias sem inspeção": troca e tira repetição.
update configuracoes set valor = (
  select coalesce(jsonb_agg(distinct case when e = :'de' then :'para' else e end), '[]'::jsonb)
    from jsonb_array_elements_text(valor) e
), atualizado_em = now()
 where chave = 'inspecao_dispensa_categorias' and valor ? :'de';
-- A categoria que sai fica desativada no cadastro (o histórico continua com o registro).
update listas set ativo = false, atualizado_em = now(), versao = versao + 1
 where tipo = 'CATEGORIA' and valor = :'de' and ativo;
insert into auditoria (usuario_email, usuario_nome, entidade, entidade_id, rotulo, acao, motivo, antes, depois)
select 'sistema', 'Ajuste no servidor', 'lista', coalesce((select id::text from listas where tipo = 'CATEGORIA' and valor = :'de'), '0'),
       :'de', 'Categoria juntada com outra', 'Categoria repetida (mesma palavra com outro acento ou no plural).',
       jsonb_build_object('categoria', :'de'), to_jsonb(c) || jsonb_build_object('categoria', :'para')
  from contagem c;
select * from contagem;
commit;
SQL
echo "Pronto. Para desfazer: docker compose --env-file .env.producao exec -T db pg_restore -U compras -d compras --clean --if-exists < $backup"
