#!/bin/sh
# Run on the VPS: pull the latest dev, rebuild, restart, and check it answers.
set -eu
cd "$(dirname "$0")/../.."
git pull --ff-only origin dev
compose="docker compose --env-file /opt/brevo/.env -f deploy/vps/compose.yml"
$compose up -d --build
for _ in $(seq 30); do
  if curl -fsS http://127.0.0.1:3400/health; then echo; exit 0; fi
  sleep 2
done
echo "The app did not come up. Last log lines:" >&2
$compose logs --tail 50 >&2
exit 1
