#!/bin/sh
# Passa os pedidos de uma pessoa para outra (troca o solicitante).
# Uso, no servidor:
#   sh ~/apps/compras/deploy/importacao/trocar-solicitante.sh processos.innomaker@gmail.com rebecacarvalho.innomaker@gmail.com
# Primeiro mostra quantos pedidos vão mudar e pede confirmação. Faz backup do banco antes de gravar.
# A troca roda numa transação só e fica registrada na auditoria de cada pedido.
set -eu
umask 077
de=$(printf '%s' "${1:-}" | tr 'A-Z' 'a-z')
para=$(printf '%s' "${2:-}" | tr 'A-Z' 'a-z')
case "$de$para" in *"'"*) echo "E-mail inválido." >&2; exit 1 ;; esac
[ -n "$de" ] && [ -n "$para" ] || { echo "Uso: sh trocar-solicitante.sh e-mail-de e-mail-para" >&2; exit 1; }
cd "$HOME/apps/compras/deploy"
psql() { docker compose --env-file .env.producao exec -T db psql -U compras -d compras -v ON_ERROR_STOP=1 "$@"; }

echo "Pedidos de $de que vão passar para $para:"
psql -At -c "select count(*) from pedidos p join usuarios u on u.id = p.solicitante_id where lower(u.email) = '$de'"
psql -At -c "select count(*) from usuarios where lower(email) = '$para'" | grep -qx 1 \
  || { echo "Não existe cadastro de $para. Ela precisa entrar no sistema uma vez antes." >&2; exit 1; }
printf 'Confirmar a troca? Digite SIM: '
read -r resp
[ "$resp" = "SIM" ] || { echo "Nada foi alterado."; exit 0; }

pasta="$HOME/backups/compras"
mkdir -p "$pasta"
backup="$pasta/antes-da-troca-$(TZ=America/Sao_Paulo date +%Y%m%d-%H%M%S).dump"
docker compose --env-file .env.producao exec -T db pg_dump -U compras -d compras -Fc > "$backup"
test -s "$backup" || { echo "O backup saiu vazio. Nada foi alterado." >&2; exit 1; }
echo "Backup em $backup"

psql <<SQL
begin;
with de as (select id, email, nome from usuarios where lower(email) = '$de'),
     para as (select id, email, nome from usuarios where lower(email) = '$para'),
     trocados as (
       update pedidos p set solicitante_id = (select id from para), atualizado_em = now(), versao = versao + 1
        where p.solicitante_id in (select id from de)
       returning p.id, p.codigo
     )
insert into auditoria (usuario_email, usuario_nome, entidade, entidade_id, rotulo, acao, motivo, antes, depois)
select 'sistema', 'Ajuste no servidor', 'pedido', t.id::text, t.codigo, 'Solicitante trocado',
       'Pedidos registrados com o e-mail de processos passam para a pessoa que fez o pedido.',
       jsonb_build_object('solicitante', (select email from de)), jsonb_build_object('solicitante', (select email from para))
  from trocados t;
select count(*) as pedidos_trocados from auditoria where acao = 'Solicitante trocado' and data > now() - interval '1 minute';
commit;
SQL
echo "Pronto. Para desfazer: docker compose --env-file .env.producao exec -T db pg_restore -U compras -d compras --clean --if-exists < $backup"
