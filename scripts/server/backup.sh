#!/usr/bin/env bash
# Backs up LinkTrack: the database and the uploaded audio and artwork.
# install.sh runs this every night with a systemd timer; run it by hand with
#   sudo ./scripts/server/backup.sh
#
# Writes to BACKUP_DIR (default /var/backups/linktrack) and keeps
# BACKUP_KEEP_DAYS days (default 3), then frees disk space (clean_up_disk).
# With BACKUP_GCS_BUCKET set in .env, it also copies each backup, encrypted,
# to that Google Cloud Storage bucket (offsite.sh), so a lost VM does not take
# the backups with it.
#
# Exits with 3 when the backup is saved here but the copy to Google Cloud
# failed. That backup then does not count as finished on the admin health
# screen, so a copy that keeps failing leads to the "backup is missing" email.
set -euo pipefail
# shellcheck source=scripts/server/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
# shellcheck source=scripts/server/offsite.sh
source "$(dirname "${BASH_SOURCE[0]}")/offsite.sh"
require_root

keep_days="$(env_value BACKUP_KEEP_DAYS)"
keep_days="${keep_days:-3}"
[[ "$keep_days" =~ ^[0-9]+$ ]] || fail "BACKUP_KEEP_DAYS must be a number of days"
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
# database. The off-site copy holds it too, encrypted with the rest.
cp "$REPO_DIR/.env" "$target/env.backup"

offsite_status=0
if offsite_enabled; then
  say "Copying the backup, encrypted, to Google Cloud Storage"
  offsite_upload "$target" "$stamp" || offsite_status=$?
fi

say "Removing local backups older than $keep_days days"
find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -mtime +"$keep_days" -exec rm -rf {} +

# When the last backup finished, readable by the web app for the admin health
# screen (deploy/docker-compose.server.yml mounts only this folder, never the
# backups, which hold personal data and the .env copy).
if [ "$offsite_status" -eq 0 ]; then
  install -d -m 755 "$STATUS_DIR"
  date -u +%Y-%m-%dT%H:%M:%SZ >"$STATUS_DIR/last-backup"
  chmod 644 "$STATUS_DIR/last-backup"
fi

du -sh "$target"
clean_up_disk

if [ "$offsite_status" -ne 0 ]; then
  printf '\n\033[1;31m%s\033[0m\n' "The backup is saved on this server ($target), but copying it to Google Cloud failed: see the error above." >&2
  exit "$BACKUP_OFFSITE_FAILED"
fi
say "Backup done: $target"
