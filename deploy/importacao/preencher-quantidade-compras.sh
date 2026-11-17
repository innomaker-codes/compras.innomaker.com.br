#!/bin/sh
# Preenche a quantidade das compras importadas da planilha sem quantidade (aparecia "0 de 0 un aceitos"),
# usando a quantidade do item pedido. Só mexe em compras sem quantidade e não canceladas, cujo item
# tem quantidade. As que sobrarem aparecem em Acompanhamento com "Quantidade não informada" e o botão
# "Informar quantidade".
# Uso, no servidor:
#   sh ~/apps/compras/deploy/importacao/preencher-quantidade-compras.sh
# Mostra a lista, pede confirmação e faz backup do banco antes de gravar.
set -eu
umask 077
cd "$HOME/apps/compras/deploy"
psql() { docker compose --env-file .env.producao exec -T db psql -U compras -d compras -v ON_ERROR_STOP=1 "$@"; }

consulta="select co.id, p.codigo as pedido, i.nome as item, i.quantidade, i.unidade, co.situacao
  from compras co join pedido_itens i on i.id = co.item_id join pedidos p on p.id = i.pedido_id
 where (co.quantidade is null or co.quantidade <= 0) and co.situacao <> 'CANCELADO' and i.quantidade > 0"

echo "Compras sem quantidade que vão receber a quantidade do item pedido:"
psql -c "$consulta order by co.id"
n=$(psql -At -c "select count(*) from ($consulta) x")
echo "Sem como deduzir (item também sem quantidade):"
psql -At -c "select count(*) from compras co join pedido_itens i on i.id = co.item_id
  where (co.quantidade is null or co.quantidade <= 0) and co.situacao <> 'CANCELADO' and not (i.quantidade > 0)"
[ "$n" -gt 0 ] || { echo "Nenhuma compra para preencher."; exit 0; }
printf 'Preencher estas %s compra(s)? Digite SIM: ' "$n"
read -r resp
[ "$resp" = "SIM" ] || { echo "Nada foi alterado."; exit 0; }

pasta="$HOME/backups/compras"
mkdir -p "$pasta"
backup="$pasta/antes-quantidade-compras-$(TZ=America/Sao_Paulo date +%Y%m%d-%H%M%S).dump"
docker compose --env-file .env.producao exec -T db pg_dump -U compras -d compras -Fc > "$backup"
test -s "$backup" || { echo "O backup saiu vazio. Nada foi alterado." >&2; exit 1; }
echo "Backup em $backup"

psql <<SQL
begin;
create temp table alvo on commit drop as $consulta;
update compras co set quantidade = a.quantidade, atualizado_em = now(), versao = co.versao + 1 from alvo a where co.id = a.id;
insert into auditoria (usuario_email, usuario_nome, entidade, entidade_id, rotulo, acao, motivo, antes, depois)
select 'sistema', 'Ajuste no servidor', 'compra', a.id::text, a.pedido || ' ' || a.item, 'Quantidade da compra informada',
       'Compra importada sem quantidade: usada a quantidade do item pedido.',
       jsonb_build_object('quantidade', null), jsonb_build_object('quantidade', a.quantidade)
  from alvo a;
select count(*) as compras_preenchidas from alvo;
commit;
SQL
echo "Pronto. Para desfazer: docker compose --env-file .env.producao exec -T db pg_restore -U compras -d compras --clean --if-exists < $backup"
