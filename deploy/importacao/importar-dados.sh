#!/bin/sh
# Importa o histórico de compras/reembolsos e o inventário antigo no banco do servidor.
# Antes: o código já atualizado (git pull + docker compose up -d --build) e os arquivos
#   ~/.compras-importacao/pacote-sc.json e ~/.compras-importacao/inventario.json copiados do computador.
# Uso, no servidor: sh ~/apps/compras/deploy/importacao/importar-dados.sh
# Faz backup do banco antes. Cada carga roda numa transação e não duplica se rodar de novo.
set -eu
umask 077
dados="$HOME/.compras-importacao"
cd "$HOME/apps/compras/deploy"
dc() { docker compose --env-file .env.producao "$@"; }

test -s "$dados/pacote-sc.json" || { echo "Falta $dados/pacote-sc.json (compras e reembolsos)." >&2; exit 1; }
test -s "$dados/inventario.json" || { echo "Falta $dados/inventario.json (inventário)." >&2; exit 1; }
dc ps --status running --services | grep -qx app || { echo "O sistema (app) não está rodando. Rode: docker compose --env-file .env.producao up -d --build" >&2; exit 1; }

pasta="$HOME/backups/compras"
mkdir -p "$pasta"
backup="$pasta/antes-da-importacao-$(TZ=America/Sao_Paulo date +%Y%m%d-%H%M%S).dump"
echo "1/3 Backup do banco em $backup"
dc exec -T db pg_dump -U compras -d compras -Fc > "$backup"
test -s "$backup" || { echo "O backup saiu vazio. Nada foi importado." >&2; exit 1; }

echo "2/3 Compras, reembolsos e pagamentos"
dc exec -T app node scripts/importar-sc.mjs - --aplicar < "$dados/pacote-sc.json"

echo "3/3 Inventário"
dc exec -T app node scripts/importar-inventario.mjs - --aplicar < "$dados/inventario.json"

echo
echo "IMPORTAÇÃO CONCLUÍDA. Backup anterior: $backup"
echo "Para desfazer (volta o banco ao estado do backup):"
echo "  cd ~/apps/compras/deploy && docker compose --env-file .env.producao exec -T db pg_restore -U compras -d compras --clean --if-exists < $backup"
