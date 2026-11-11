#!/bin/sh
# Backup diário do banco e dos anexos. Agendar no servidor (crontab -e):
#   30 2 * * * /caminho/deploy/backup.sh >> /var/log/backup-compras.log 2>&1
# Depois, copie a pasta $DESTINO para fora da empresa (Google Drive, disco remoto).
set -e
cd "$(dirname "$0")"
DESTINO=${DESTINO:-/srv/backups/compras}
DATA=$(date +%Y-%m-%d)
mkdir -p "$DESTINO"
docker compose exec -T db pg_dump -U compras -d compras -Fc > "$DESTINO/banco-$DATA.dump"
docker compose run --rm -v "$DESTINO":/destino --entrypoint sh app -c "tar czf /destino/anexos-$DATA.tar.gz -C /app/data anexos"
find "$DESTINO" -type f -mtime +30 -delete
echo "Backup $DATA concluído."
