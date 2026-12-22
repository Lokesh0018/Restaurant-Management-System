#!/bin/sh
# Daily database backup: deploy/backups/restaurant-YYYY-MM-DD-HHMMSS.sql.gz, keeps the last 14 days.
# Optional first argument: a different name prefix (restore.sh uses before-restore).
# Run by hand:  ./backup.sh
# Every night at 03:00 (crontab -e):  0 3 * * * /opt/rms/deploy/backup.sh >> /opt/rms/deploy/backups/backup.log 2>&1
set -eu
cd "$(dirname "$0")"
mkdir -p backups
prefix="${1:-restaurant}"
file="backups/${prefix}-$(date +%F-%H%M%S).sql.gz"
docker compose exec -T postgres pg_dump -U rms -d restaurant --clean --if-exists | gzip > "$file.part"
mv "$file.part" "$file"
find backups \( -name 'restaurant-*.sql.gz' -o -name 'before-restore-*.sql.gz' \) -mtime +14 -delete
echo "$(date '+%F %T') backup written: $file ($(du -h "$file" | cut -f1))"
