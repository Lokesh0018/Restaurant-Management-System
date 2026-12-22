#!/bin/sh
# After uploading new project files: back up, rebuild the app and restart it (a few seconds of downtime).
set -eu
cd "$(dirname "$0")"
./backup.sh
docker compose up -d --build
docker image prune -f > /dev/null
docker compose ps
