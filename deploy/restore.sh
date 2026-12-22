#!/bin/sh
# Put a backup back into the database. Everything currently in the database is replaced.
#   ./restore.sh backups/restaurant-2026-12-14-030000.sql.gz
set -eu
cd "$(dirname "$0")"
file="${1:-}"
[ -f "$file" ] || { echo "Usage: ./restore.sh backups/<file>.sql.gz"; ls backups 2>/dev/null; exit 1; }
printf 'This REPLACES all current orders, menu and staff with %s. Type YES to continue: ' "$file"
read answer
[ "$answer" = "YES" ] || { echo "Cancelled."; exit 1; }
./backup.sh before-restore   # safety copy of the current data first (its own name, never overwrites $file)
docker compose stop app
gunzip -c "$file" | docker compose exec -T postgres psql -q -v ON_ERROR_STOP=1 -U rms -d restaurant
docker compose start app
echo "Restored $file"
