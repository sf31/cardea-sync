#!/usr/bin/env bash
# Writes a compressed database dump to deploy/backups/ and deletes dumps
# older than KEEP_DAYS (default 14). Run it from cron; see the Backups
# section of docs/self-hosting.md. Copy deploy/backups/ off this machine.
set -euo pipefail

# Dumps contain email addresses, password hashes and household data.
umask 077
cd "$(dirname "$0")"

keep_days="${KEEP_DAYS:-14}"
if ! [[ "$keep_days" =~ ^[1-9][0-9]*$ ]]; then
  echo "KEEP_DAYS must be a positive whole number of days." >&2
  exit 1
fi

mkdir -p backups
chmod 700 backups
name="backups/cardea-sync-$(date -u +%Y-%m-%d-%H%M).sql.gz"
partial="$name.partial"
trap 'rm -f "$partial"' EXIT

# Write to a temporary file first, so a failed dump never looks like a backup.
docker compose exec -T postgres \
  pg_dump -U cardea -d cardea_sync --clean --if-exists | gzip > "$partial"
gzip -t "$partial"
mv "$partial" "$name"

find backups -maxdepth 1 -type f -name 'cardea-sync-*.sql.gz' \
  -mmin "+$((keep_days * 24 * 60))" -delete

echo "Backup written: deploy/$name"
