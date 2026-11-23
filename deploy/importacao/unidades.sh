#!/bin/sh
# Revisa as unidades de medida e troca as que vieram com número da planilha antiga ("11", "1un", "2un").
# A unidade é só a unidade de medida (un, Caixa, m, kg, m²); a quantidade fica no campo Quantidade.
#
# 1) Ver as unidades, onde são usadas e quais estão erradas:
#      sh ~/apps/compras/deploy/importacao/unidades.sh
# 2) Trocar uma unidade errada por uma certa (a primeira passa a ser a segunda):
#      sh ~/apps/compras/deploy/importacao/unidades.sh trocar "1un" "un"
#    Troca nos materiais, itens de pedido e estoque. A unidade errada é desativada (some da
#    solicitação, mas não do histórico). Mostra o que muda, pede confirmação e faz backup antes.
#    Tudo numa transação só e registrado na auditoria.
set -eu
umask 077
cd "$HOME/apps/compras/deploy"
psql() { docker compose --env-file .env.producao exec -T db psql -U compras -d compras -v ON_ERROR_STOP=1 "$@"; }

USOS="with v as (
  select valor from listas where tipo = 'UNIDADE'
  union select unidade from materiais union select unidade from pedido_itens union select unidade from estoque_itens
)
select case when v.valor ~ '[0-9]' then 'ERRADA (tem número)' else '' end as aviso,
       v.valor as unidade,
       coalesce((select case when l.ativo then 'ativa' else 'desativada' end from listas l where l.tipo = 'UNIDADE' and l.valor = v.valor), 'fora do cadastro') as cadastro,
       (select count(*) from materiais x where x.unidade = v.valor) as materiais,
       (select count(*) from pedido_itens x where x.unidade = v.valor) as itens_pedido,
       (select count(*) from estoque_itens x where x.unidade = v.valor) as estoque
  from v
 order by (v.valor ~ '[0-9]') desc, lower(v.valor)"

if [ "${1:-}" != "trocar" ]; then
  echo "Unidades e onde são usadas:"
  psql -c "$USOS"
  echo
  echo "Para trocar: sh $0 trocar \"unidade errada\" \"unidade certa\"   (ex.: trocar \"1un\" \"un\")"
  exit 0
fi

de="${2:-}"
para="${3:-}"
[ -n "$de" ] && [ -n "$para" ] || { echo "Uso: sh unidades.sh trocar \"unidade errada\" \"unidade certa\"" >&2; exit 1; }
[ "$de" != "$para" ] || { echo "As duas unidades são iguais." >&2; exit 1; }

fica=$(psql -At -v para="$para" <<'SQL'
select valor from listas where tipo = 'UNIDADE' and ativo and valor = :'para';
SQL
)
[ -n "$fica" ] || { echo "\"$para\" não é uma unidade ativa do cadastro. Confira o nome na lista (maiúsculas contam)." >&2; exit 1; }

echo "\"$de\" vai virar \"$fica\". Registros que mudam:"
psql -v de="$de" <<'SQL'
select (select count(*) from materiais where unidade = :'de') as materiais,
       (select count(*) from pedido_itens where unidade = :'de') as itens_pedido,
       (select count(*) from estoque_itens where unidade = :'de') as estoque,
       (select count(*) from listas where tipo = 'UNIDADE' and valor = :'de' and ativo) as cadastro_desativado;
SQL
printf 'Confirmar? Digite SIM: '
read -r resp
[ "$resp" = "SIM" ] || { echo "Nada foi alterado."; exit 0; }

pasta="$HOME/backups/compras"
mkdir -p "$pasta"
backup="$pasta/antes-de-trocar-unidade-$(TZ=America/Sao_Paulo date +%Y%m%d-%H%M%S).dump"
docker compose --env-file .env.producao exec -T db pg_dump -U compras -d compras -Fc > "$backup"
test -s "$backup" || { echo "O backup saiu vazio. Nada foi alterado." >&2; exit 1; }
echo "Backup em $backup"

psql -v de="$de" -v para="$fica" <<'SQL'
begin;
create temp table contagem as
select (select count(*) from materiais where unidade = :'de') as materiais,
       (select count(*) from pedido_itens where unidade = :'de') as itens_pedido,
       (select count(*) from estoque_itens where unidade = :'de') as estoque;
update materiais set unidade = :'para', atualizado_em = now(), versao = versao + 1 where unidade = :'de';
update pedido_itens set unidade = :'para', atualizado_em = now(), versao = versao + 1 where unidade = :'de';
update estoque_itens set unidade = :'para', atualizado_em = now(), versao = versao + 1 where unidade = :'de';
update listas set ativo = false, atualizado_em = now(), versao = versao + 1
 where tipo = 'UNIDADE' and valor = :'de' and ativo;
insert into auditoria (usuario_email, usuario_nome, entidade, entidade_id, rotulo, acao, motivo, antes, depois)
select 'sistema', 'Ajuste no servidor', 'lista', coalesce((select id::text from listas where tipo = 'UNIDADE' and valor = :'de'), '0'),
       :'de', 'Unidade trocada por outra', 'Unidade com número vinda da planilha antiga; fica só a unidade de medida.',
       jsonb_build_object('unidade', :'de'), to_jsonb(c) || jsonb_build_object('unidade', :'para')
  from contagem c;
select * from contagem;
commit;
SQL
echo "Pronto. Para desfazer: docker compose --env-file .env.producao exec -T db pg_restore -U compras -d compras --clean --if-exists < $backup"
