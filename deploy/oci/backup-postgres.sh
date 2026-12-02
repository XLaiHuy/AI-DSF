#!/usr/bin/env bash
set -euo pipefail
umask 077

repo_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
backup_dir=/var/backups/fincopilot
install -d -m 0700 "$backup_dir"
exec 9>"$backup_dir/.backup.lock"
flock -n 9 || exit 0

cd -- "$repo_dir"
backup_name="fincopilot-$(date -u +%Y%m%dT%H%M%SZ).sql.gz"
temporary_dump=$(mktemp "$backup_dir/.fincopilot.XXXXXXXX")
trap 'rm -f -- "$temporary_dump"' EXIT

docker compose -f docker-compose.prod.yml exec -T postgres sh -ec \
  'exec pg_dump --no-owner --no-privileges -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  | gzip -c > "$temporary_dump"
gzip -t "$temporary_dump"
mv -- "$temporary_dump" "$backup_dir/$backup_name"
find "$backup_dir" -maxdepth 1 -type f -name 'fincopilot-????????T??????Z.sql.gz' -mmin +10080 -delete
printf 'Backup saved to %s\n' "$backup_dir/$backup_name"
