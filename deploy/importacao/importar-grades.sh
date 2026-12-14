#!/bin/sh
set -eu
umask 077
arquivo="${1:?Informe a carga privada das grades.}"
test -s "$arquivo" || { echo 'Falta a carga privada de grades.' >&2; exit 1; }
cd "$HOME/apps/compras/deploy"
dc() { docker compose --env-file .env.producao "$@"; }
dc ps --status running --services | grep -qx app || { echo 'O app precisa estar em execução.' >&2; exit 1; }
mkdir -p "$HOME/backups/compras"
backup="$HOME/backups/compras/antes-grades-$(date +%Y%m%d-%H%M%S).dump"
dc exec -T db pg_dump -U compras -d compras -Fc < /dev/null > "$backup"
test -s "$backup" || { echo 'Backup vazio; importação interrompida.' >&2; exit 1; }
dc exec -T app node --input-type=module - < "$arquivo"
echo "Grades importadas. Histórico anterior preservado. Backup: $backup"
