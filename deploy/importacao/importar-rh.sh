#!/bin/sh
# Executar após atualizar o código e enviar o pacote privado para ~/.compras-importacao/pacote-rh.json.
set -eu
umask 077
pacote="${1:-$HOME/.compras-importacao/pacote-rh.json}"
verificador="${2:-}"
test -s "$pacote" || { echo "Falta o pacote privado $pacote" >&2; exit 1; }
cd "$HOME/apps/compras/deploy"
dc() { docker compose --env-file .env.producao "$@"; }
dc ps --status running --services | grep -qx app || { echo 'O app precisa estar em execução.' >&2; exit 1; }
dc exec -T app node -e 'const fs=require("node:fs");for(const f of ["scripts/importar-pacote-rh.mjs","src/db/importar-rh-horarios.js"])fs.accessSync(f)' || {
  echo 'O app do servidor ainda precisa receber o codigo de importacao do RH. Atualize o codigo e reconstrua o app antes de repetir.' >&2; exit 1;
}
if [ -n "$verificador" ]; then test -s "$verificador" || { echo 'Falta o arquivo de conferencia.' >&2; exit 1; }; fi
mkdir -p "$HOME/backups/compras"
backup="$HOME/backups/compras/antes-rh-$(date +%Y%m%d-%H%M%S).dump"
dc exec -T db pg_dump -U compras -d compras -Fc > "$backup"
test -s "$backup" || { echo 'Backup vazio; importação interrompida.' >&2; exit 1; }
dc exec -T app node scripts/importar-pacote-rh.mjs - --aplicar < "$pacote"
if [ -n "$verificador" ]; then dc exec -T app node --input-type=module - < "$verificador"; fi
echo "Carga de RH concluída. Backup anterior: $backup"
