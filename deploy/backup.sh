#!/bin/sh
# Backup diário do banco e dos anexos. Agendar no servidor (crontab -e):
#   30 2 * * * /home/nabo/apps/compras/deploy/backup.sh >> /home/nabo/backup-compras.log 2>&1
# Depois, copie a pasta $DESTINO para fora da empresa (Google Drive, disco remoto).
set -e
cd "$(dirname "$0")"
DESTINO=${DESTINO:-$HOME/backups/compras}
DATA=$(date +%Y-%m-%d)
DC="docker compose --env-file .env.producao"
mkdir -p "$DESTINO"
$DC exec -T db pg_dump -U compras -d compras -Fc > "$DESTINO/banco-$DATA.dump"
$DC exec -T app tar czf - -C /app/data anexos > "$DESTINO/anexos-$DATA.tar.gz"
find "$DESTINO" -type f -mtime +30 -delete
echo "Backup $DATA concluído em $DESTINO."
