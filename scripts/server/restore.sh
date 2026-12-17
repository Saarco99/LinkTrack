#!/usr/bin/env bash
# Puts a backup back: REPLACES the current database and uploads with it.
#   sudo ./scripts/server/restore.sh                 # lists the backups
#   sudo ./scripts/server/restore.sh 2026-12-17T0330Z
#
# The .env in use must hold the same ENCRYPTION_KEY as when the backup was
# made (the backup folder keeps a copy in env.backup), or saved mailbox
# passwords cannot be read and have to be entered again.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
require_root

if [ $# -eq 0 ]; then
  echo "Backups in $BACKUP_DIR:"
  ls -1 "$BACKUP_DIR" 2>/dev/null || echo "  (none)"
  echo
  echo "Restore one with: sudo $0 <name>"
  exit 0
fi

name="$1"
[[ "$name" =~ ^[0-9A-Za-z:.-]+$ ]] || fail "that is not a backup name"
source_dir="$BACKUP_DIR/$name"
[ -f "$source_dir/database.dump" ] || fail "no backup at $source_dir"
[ -f "$source_dir/uploads.tar.gz" ] || fail "$source_dir has no uploads.tar.gz"

db_user="$(env_value POSTGRES_USER)"
db_name="$(env_value POSTGRES_DB)"
db_user="${db_user:-linktrack}"
db_name="${db_name:-linktrack}"

if [ -f "$source_dir/env.backup" ] &&
  [ "$(grep -E '^ENCRYPTION_KEY=' "$source_dir/env.backup")" != "$(grep -E '^ENCRYPTION_KEY=' "$REPO_DIR/.env")" ]; then
  echo "Warning: ENCRYPTION_KEY in .env differs from the one in this backup."
  echo "Saved mailbox passwords will not open. The backup's .env is $source_dir/env.backup"
fi

echo
echo "This REPLACES everything in LinkTrack (all tracks, contacts, campaigns and"
echo "stats) with the backup from $name. Anything newer is lost."
read -r -p "Type RESTORE to continue: " answer
[ "$answer" = "RESTORE" ] || fail "nothing changed"

say "Taking a safety backup of the current state first"
"$REPO_DIR/scripts/server/backup.sh"

say "Stopping the app"
compose stop web worker

say "Restoring the database"
compose exec -T postgres pg_restore -U "$db_user" -d "$db_name" --clean --if-exists --no-owner \
  <"$source_dir/database.dump"

say "Restoring uploads"
docker run --rm -i -v "$UPLOADS_VOLUME:/data" alpine:3 \
  sh -c 'find /data -mindepth 1 -delete && tar -C /data -xzf -' <"$source_dir/uploads.tar.gz"

say "Starting the app (newer database changes are applied on start)"
compose up -d

say "Restored $name"
