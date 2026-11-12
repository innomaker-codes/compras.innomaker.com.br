#!/bin/sh
# Executar no servidor. Faz backup e cadastra apenas os centros da carga revisada.
set -eu
umask 077

sql=${1:-/tmp/001-centros-sc.sql}
if [ ! -s "$sql" ]; then
  echo "Arquivo SQL ausente ou vazio: $sql" >&2
  exit 1
fi
cd "$HOME/apps/compras/deploy"
mkdir -p "$HOME/backups/compras"
backup="$HOME/backups/compras/antes-centros-$(date +%Y%m%d-%H%M%S)-$$.dump"
docker compose --env-file .env.producao exec -T db pg_dump -U compras -d compras -Fc > "$backup"
test -s "$backup"
echo "Backup salvo em: $backup"
docker compose --env-file .env.producao exec -T db psql -X -v ON_ERROR_STOP=1 -U compras -d compras < "$sql"
echo 'Carga de centros concluída. Pedidos e histórico financeiro ainda não foram importados.'
