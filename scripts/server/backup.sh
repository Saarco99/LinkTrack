#!/usr/bin/env bash
# Backs up LinkTrack: the database and the uploaded audio and artwork.
# install.sh runs this every night with a systemd timer; run it by hand with
#   sudo ./scripts/server/backup.sh
#
# Writes to BACKUP_DIR (default /var/backups/linktrack) and keeps
# BACKUP_KEEP_DAYS days (default 3), then frees disk space (clean_up_disk). With BACKUP_GCS_BUCKET set in .env, it
# also copies each backup to that Google Cloud Storage bucket, so a lost VM
# does not take the backups with it.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
require_root

keep_days="$(env_value BACKUP_KEEP_DAYS)"
keep_days="${keep_days:-3}"
[[ "$keep_days" =~ ^[0-9]+$ ]] || fail "BACKUP_KEEP_DAYS must be a number of days"
bucket="$(env_value BACKUP_GCS_BUCKET)"
db_user="$(env_value POSTGRES_USER)"
db_name="$(env_value POSTGRES_DB)"
db_user="${db_user:-linktrack}"
db_name="${db_name:-linktrack}"

stamp="$(date -u +%Y-%m-%dT%H%MZ)"
target="$BACKUP_DIR/$stamp"
# Backups hold contacts' personal data and encrypted mailbox passwords.
umask 077
mkdir -p "$target"

say "Saving the database"
# pg_dump's custom format is compressed and lets restore.sh replace
# everything in one step.
compose exec -T postgres pg_dump -U "$db_user" -d "$db_name" --format=custom \
  >"$target/database.dump"

say "Saving uploaded audio and artwork"
# .marked holds the copies made for downloads, which are made again when needed.
# A stream copy still being made (.encoding) may be gone before tar reads it.
docker run --rm -v "$UPLOADS_VOLUME:/data:ro" alpine:3 \
  tar -C /data --exclude=./.marked --exclude='*.encoding' -czf - . \
  >"$target/uploads.tar.gz"

# The encryption key in .env is needed to read the mailbox passwords in the
# database. Kept here on the server only, never uploaded to the bucket.
cp "$REPO_DIR/.env" "$target/env.backup"

if [ -n "$bucket" ]; then
  command -v gcloud >/dev/null || fail "BACKUP_GCS_BUCKET is set but gcloud is not installed"
  say "Copying to gs://$bucket/$stamp"
  gcloud storage cp "$target/database.dump" "$target/uploads.tar.gz" "gs://$bucket/$stamp/" --quiet
fi

say "Removing local backups older than $keep_days days"
find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -mtime +"$keep_days" -exec rm -rf {} +

# When the last backup finished, readable by the web app for the admin health
# screen (deploy/docker-compose.server.yml mounts only this folder, never the
# backups, which hold personal data and the .env copy).
install -d -m 755 /var/lib/linktrack
date -u +%Y-%m-%dT%H:%M:%SZ >/var/lib/linktrack/last-backup
chmod 644 /var/lib/linktrack/last-backup

du -sh "$target"
say "Backup done: $target"

clean_up_disk
