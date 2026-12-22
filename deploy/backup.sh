#!/usr/bin/env bash
set -euo pipefail
umask 077
: "${SOURCE_DATABASE_URL:?}" "${SOURCE_MONGODB_URI:?}" "${SOURCE_MONGODB_DB:?}"
dir="${BACKUP_DIR:-.data/backups}/$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$dir"
PGDATABASE="$SOURCE_DATABASE_URL" pg_dump --format=custom --file="$dir/commerce.dump"
pg_restore --list "$dir/commerce.dump" >"$dir/toc"
printf 'uri: "%s"\n' "$SOURCE_MONGODB_URI" >"$dir/.mongo"
trap 'unlink "$dir/.mongo"' EXIT
mongodump --config="$dir/.mongo" --db="$SOURCE_MONGODB_DB" --gzip --archive="$dir/sessions.gz"
(cd "$dir" && sha256sum commerce.dump sessions.gz > SHA256SUMS)
echo "Backup directory $dir"
