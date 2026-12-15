#!/bin/sh
# Virada da planilha antiga do RH (docs/rh.md "Virada da planilha antiga").
# Rode no servidor depois de atualizar o código (git pull e up -d --build) e de enviar o pacote privado
# para ~/.compras-importacao/pacote-rh-virada.json. Mostra a conferência, pede confirmação, faz backup e grava.
set -eu
umask 077
pacote="${1:-$HOME/.compras-importacao/pacote-rh-virada.json}"
test -s "$pacote" || { echo "Falta o pacote privado $pacote" >&2; exit 1; }
cd "$HOME/apps/compras/deploy"
dc() { docker compose --env-file .env.producao "$@"; }
dc ps --status running --services | grep -qx app || { echo 'O app precisa estar em execução.' >&2; exit 1; }
dc exec -T app test -f scripts/importar-rh-virada.mjs || { echo 'O app ainda não tem a importação da virada. Atualize o código e reconstrua o app (git pull e up -d --build).' >&2; exit 1; }
echo '== Conferência (nada é gravado) =='
dc exec -T app node scripts/importar-rh-virada.mjs - < "$pacote"
printf '\nConfira os saldos de abertura acima. Para gravar, digite APLICAR: '
read -r resposta
[ "$resposta" = "APLICAR" ] || { echo 'Nada foi gravado.'; exit 0; }
mkdir -p "$HOME/backups/compras"
backup="$HOME/backups/compras/antes-virada-rh-$(date +%Y%m%d-%H%M%S).dump"
dc exec -T db pg_dump -U compras -d compras -Fc > "$backup"
test -s "$backup" || { echo 'Backup vazio; nada foi gravado.' >&2; exit 1; }
dc exec -T app node scripts/importar-rh-virada.mjs - --aplicar < "$pacote"
echo "Virada concluída. Backup anterior: $backup"
