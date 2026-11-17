#!/bin/sh
# Cancela os reembolsos que ficaram abertos com a compra já cancelada (antes da regra em cascata).
# Uso, no servidor, depois do deploy desta versão (precisa da migração 015):
#   sh ~/apps/compras/deploy/importacao/cancelar-reembolsos-de-compras-canceladas.sh
# Mostra a lista, pede confirmação e faz backup do banco antes de gravar.
# Reembolso que já tinha pagamento fica como "estorno a receber" para o Financeiro cobrar.
# Tudo numa transação só e registrado na auditoria de cada reembolso.
set -eu
umask 077
cd "$HOME/apps/compras/deploy"
psql() { docker compose --env-file .env.producao exec -T db psql -U compras -d compras -v ON_ERROR_STOP=1 "$@"; }

consulta="select r.id, r.codigo, r.estado, f.nome as favorecido,
       (select coalesce(sum(valor), 0) from reembolso_despesas d where d.reembolso_id = r.id) as total,
       (select coalesce(sum(valor), 0) from pagamentos pg where pg.reembolso_id = r.id and not pg.anulado) as pago
  from reembolsos r join compras co on co.id = r.compra_id join usuarios f on f.id = r.favorecido_id
 where co.situacao = 'CANCELADO' and r.estado not in ('CANCELADO', 'RECUSADO')"

echo "Reembolsos abertos com a compra cancelada:"
psql -c "$consulta order by r.id"
n=$(psql -At -c "select count(*) from ($consulta) x")
[ "$n" -gt 0 ] || { echo "Nenhum. Nada a fazer."; exit 0; }
printf 'Cancelar estes %s reembolso(s)? Digite SIM: ' "$n"
read -r resp
[ "$resp" = "SIM" ] || { echo "Nada foi alterado."; exit 0; }

pasta="$HOME/backups/compras"
mkdir -p "$pasta"
backup="$pasta/antes-cancelar-reembolsos-$(TZ=America/Sao_Paulo date +%Y%m%d-%H%M%S).dump"
docker compose --env-file .env.producao exec -T db pg_dump -U compras -d compras -Fc > "$backup"
test -s "$backup" || { echo "O backup saiu vazio. Nada foi alterado." >&2; exit 1; }
echo "Backup em $backup"

psql <<SQL
begin;
create temp table alvo on commit drop as $consulta;
update reembolsos r set estado = 'CANCELADO', estorno_pendente = a.pago > 0.009,
       estorno_valor = case when a.pago > 0.009 then a.pago end, atualizado_em = now(), versao = r.versao + 1
  from alvo a where r.id = a.id;
insert into decisoes (entidade, entidade_id, etapa, resultado, motivo, usuario_id)
select 'reembolso', a.id, 'CANCELAMENTO', 'CANCELADO', 'Compra vinculada já estava cancelada (correção no servidor).', null from alvo a;
insert into auditoria (usuario_email, usuario_nome, entidade, entidade_id, rotulo, acao, motivo, antes, depois)
select 'sistema', 'Ajuste no servidor', 'reembolso', a.id::text, a.codigo,
       case when a.pago > 0.009 then 'Reembolso cancelado com a compra (estorno a receber)' else 'Reembolso cancelado com a compra' end,
       'A compra vinculada já estava cancelada.',
       jsonb_build_object('estado', a.estado), jsonb_build_object('estado', 'CANCELADO', 'estorno_valor', case when a.pago > 0.009 then a.pago end)
  from alvo a;
select count(*) as cancelados, count(*) filter (where pago > 0.009) as com_estorno_a_receber from alvo;
commit;
SQL
echo "Pronto. Para desfazer: docker compose --env-file .env.producao exec -T db pg_restore -U compras -d compras --clean --if-exists < $backup"
