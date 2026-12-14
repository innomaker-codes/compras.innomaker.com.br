#!/bin/sh
# Executar após atualizar o código e enviar o pacote privado para ~/.compras-importacao/pacote-rh.json.
set -eu
umask 077
pacote="$HOME/.compras-importacao/pacote-rh.json"
test -s "$pacote" || { echo "Falta o pacote privado $pacote" >&2; exit 1; }
cd "$HOME/apps/compras/deploy"
dc() { docker compose --env-file .env.producao "$@"; }
dc ps --status running --services | grep -qx app || { echo 'O app precisa estar em execução.' >&2; exit 1; }
mkdir -p "$HOME/backups/compras"
backup="$HOME/backups/compras/antes-rh-$(date +%Y%m%d-%H%M%S).dump"
dc exec -T db pg_dump -U compras -d compras -Fc > "$backup"
test -s "$backup" || { echo 'Backup vazio; importação interrompida.' >&2; exit 1; }
dc exec -T app node scripts/importar-pacote-rh.mjs - --aplicar < "$pacote"
echo "Carga de RH concluída. Backup anterior: $backup"
