#!/bin/sh
set -eu
umask 077
arquivo="${1:?Informe a carga complementar privada}"
test -s "$arquivo"
cd "$HOME/apps/compras/deploy"
dc() { docker compose --env-file .env.producao "$@"; }
dc ps --status running --services | grep -qx app
mkdir -p "$HOME/backups/compras"
backup="$HOME/backups/compras/antes-historico-rh-$(date +%Y%m%d-%H%M%S)-$$.dump"
dc exec -T db pg_dump -U compras -d compras -Fc < /dev/null > "$backup"
test -s "$backup"
dc exec -T app node scripts/importar-complemento-rh.mjs - --aplicar < "$arquivo"
echo "Histórico complementar conferido. Backup: $backup"
