#!/bin/sh
set -eu
umask 077
arquivo="${1:?Informe a carga privada das pastas.}"
test -s "$arquivo"
cd "$HOME/apps/compras/deploy"
dc() { docker compose --env-file .env.producao "$@"; }
dc ps --status running --services | grep -qx app
mkdir -p "$HOME/backups/compras"
backup="$HOME/backups/compras/antes-pastas-rh-$(date +%Y%m%d-%H%M%S).dump"
dc exec -T db pg_dump -U compras -d compras -Fc < /dev/null > "$backup"
test -s "$backup"
dc exec -T app node --input-type=module - < "$arquivo"
echo "Pastas do RH conferidas. Backup: $backup"
