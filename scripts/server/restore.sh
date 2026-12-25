#!/usr/bin/env bash
# Puts a backup back: REPLACES the current database and uploads with it.
#   sudo ./scripts/server/restore.sh                         # lists the backups on this server
#   sudo ./scripts/server/restore.sh 2026-12-17T0330Z
#   sudo ./scripts/server/restore.sh --cloud                 # lists the copies in Google Cloud
#   sudo ./scripts/server/restore.sh --cloud 2026-12-17T0330Z
#
# A copy from Google Cloud is downloaded and decrypted (BACKUP_GCS_BUCKET and
# BACKUP_GCS_PASSPHRASE in .env) into BACKUP_DIR/<date>-cloud first.
#
# The .env in use must hold the same ENCRYPTION_KEY as when the backup was
# made (the backup folder keeps a copy in env.backup), or saved mailbox
# passwords cannot be read and have to be entered again. When they differ,
# this asks whether to put the backup's key in .env.
set -euo pipefail
# shellcheck source=scripts/server/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
# shellcheck source=scripts/server/offsite.sh
source "$(dirname "${BASH_SOURCE[0]}")/offsite.sh"
require_root

if [ "${1:-}" = "--cloud" ]; then
  offsite_enabled || fail "BACKUP_GCS_BUCKET is not set in .env (docs/DEPLOY.md, Off-site backups)"
  if [ $# -eq 1 ]; then
    echo "Copies in Google Cloud (gs://$(offsite_bucket)):"
    offsite_list
    echo
    echo "Restore one with: sudo $0 --cloud <date>"
    exit 0
  fi
  [[ "$2" =~ $OFFSITE_STAMP_RE ]] || fail "\"$2\" is not a backup date like 2026-12-17T0330Z"
  name="$2-cloud"
  say "Downloading and decrypting the copy from $2"
  offsite_fetch "$2" "$BACKUP_DIR/$name"
  echo "Saved in $BACKUP_DIR/$name"
elif [ $# -eq 0 ]; then
  echo "Backups in $BACKUP_DIR:"
  ls -1 "$BACKUP_DIR" 2>/dev/null || echo "  (none)"
  echo
  echo "Restore one with: sudo $0 <name>"
  offsite_enabled && echo "Copies in Google Cloud: sudo $0 --cloud"
  exit 0
else
  name="$1"
fi

[[ "$name" =~ ^[0-9A-Za-z:.-]+$ ]] || fail "that is not a backup name"
source_dir="$BACKUP_DIR/$name"
[ -f "$source_dir/database.dump" ] || fail "no backup at $source_dir"
# Backups made before 1.6 hold the uploads as uploads.tar.gz.
[ -d "$source_dir/uploads" ] || [ -f "$source_dir/uploads.tar.gz" ] || fail "$source_dir has no uploads"
uploads="$(uploads_dir)"

backup_key=""
[ -f "$source_dir/env.backup" ] && backup_key="$(grep -E '^ENCRYPTION_KEY=' "$source_dir/env.backup" || true)"

# Answered before the wait for the lock, so that a question nobody answers
# never holds up the nightly backup. Then this script starts again with it.
if [ -z "${RESTORE_CONFIRMED:-}" ]; then
  use_backup_key=no
  if [ -n "$backup_key" ] && [ "$backup_key" != "$(grep -E '^ENCRYPTION_KEY=' "$REPO_DIR/.env" || true)" ]; then
    echo "Warning: ENCRYPTION_KEY in .env differs from the one in this backup."
    echo "With the current key, saved mailbox passwords will not open."
    echo "On a new server, answer yes. The current .env is kept as .env.before-restore."
    read -r -p "Put the backup's ENCRYPTION_KEY in .env? Type yes or no: " use_backup_key
  fi

  echo
  echo "This REPLACES everything in LinkTrack (all tracks, contacts, campaigns and"
  echo "stats) with the backup from $name. Anything newer is lost."
  read -r -p "Type RESTORE to continue: " answer
  [ "$answer" = "RESTORE" ] || fail "nothing changed"
  # Until the restore is done, no backup removes the one being put back, nor
  # does a backup that is running now.
  echo "$name" >"$BACKUP_DIR/.restoring"
  export RESTORE_CONFIRMED="${use_backup_key:-no}"
  one_at_a_time "$name"
fi
use_backup_key="$RESTORE_CONFIRMED"

db_user="$(env_value POSTGRES_USER)"
db_name="$(env_value POSTGRES_DB)"
db_user="${db_user:-linktrack}"
db_name="${db_name:-linktrack}"

say "Taking a safety backup of the current state first"
# Which removes nothing, here or in Google Cloud.
RESTORING="$name" backup_now

stopped() {
  printf '\n\033[1;31m%s\033[0m\n' "The restore stopped half-way and LinkTrack is not running. The backups are unharmed, and the state from before is kept for a week. Solve the error above (for example, make room on the disk) and run the same command again." >&2
}
trap stopped EXIT
say "Stopping the app"
compose stop web worker

say "Restoring the database"
compose exec -T postgres pg_restore -U "$db_user" -d "$db_name" --clean --if-exists --no-owner \
  <"$source_dir/database.dump"

say "Restoring uploads"
find "${uploads:?}" -mindepth 1 -delete
if [ -d "$source_dir/uploads" ]; then
  # Copies, never links: the app must not hold a backup's own files.
  find "$source_dir/uploads" -mindepth 1 -maxdepth 1 -exec cp -a -t "$uploads" {} +
else
  tar -C "$uploads" --numeric-owner -xpzf "$source_dir/uploads.tar.gz"
fi

if [ "$use_backup_key" = "yes" ]; then
  say "Putting the backup's ENCRYPTION_KEY in .env"
  cp -p "$REPO_DIR/.env" "$REPO_DIR/.env.before-restore"
  # Written in place, so .env keeps its owner and permissions.
  updated="$(awk -v line="$backup_key" '/^ENCRYPTION_KEY=/ { print line; next } { print }' "$REPO_DIR/.env")"
  printf '%s\n' "$updated" >"$REPO_DIR/.env"
fi

say "Starting the app (newer database changes are applied on start)"
compose up -d

trap - EXIT
rm -f "$BACKUP_DIR/.restoring"
say "Restored $name"
