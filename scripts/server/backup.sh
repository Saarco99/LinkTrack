#!/usr/bin/env bash
# Backs up LinkTrack: the database and the uploaded audio and artwork.
# install.sh runs this every night with a systemd timer; run it by hand with
#   sudo ./scripts/server/backup.sh
#
# Writes to BACKUP_DIR (default /var/backups/linktrack), then keeps the 2
# newest backups and the newest one of each of the last BACKUP_KEEP_DAYS days
# (default 3), and frees disk space (clean_up_disk). Every backup is complete
# by itself, but backups share the uploads they have in common (save_uploads),
# so each file takes its space once.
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
one_at_a_time "$@"

keep_days="$(env_value BACKUP_KEEP_DAYS)"
keep_days="${keep_days:-3}"
[[ "$keep_days" =~ ^[0-9]+$ ]] || fail "BACKUP_KEEP_DAYS must be a number of days"
db_user="$(env_value POSTGRES_USER)"
db_name="$(env_value POSTGRES_DB)"
db_user="${db_user:-linktrack}"
db_name="${db_name:-linktrack}"

# A backup folder is put under its date only once it is finished (below);
# folders an older version left after a failed backup lack a file.
finished_backup() {
  [[ "$1" =~ $BACKUP_STAMP_RE ]] && [ -s "$BACKUP_DIR/$1/database.dump" ] &&
    { [ -d "$BACKUP_DIR/$1/uploads" ] || [ -s "$BACKUP_DIR/$1/uploads.tar.gz" ]; }
}

backup_names() {
  find "$BACKUP_DIR/" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort -r
}

# save_uploads <folder>: fills it with the uploads as they are now. The app
# never changes a file once it is saved, so files the newest backup already
# has become hard links to it: they take no space, and stay until the last
# backup that holds them is removed. The app's own files are only ever copied.
# Left out are .marked (copies for downloads, made again when needed) and
# files still being made (.encoding, .part).
save_uploads() {
  local to="$1" from previous name file size
  from="$(uploads_dir)"
  previous=""
  while IFS= read -r name; do
    if finished_backup "$name" && [ -d "$BACKUP_DIR/$name/uploads" ]; then
      previous="$BACKUP_DIR/$name/uploads"
      break
    fi
  done < <(backup_names)

  mkdir "$to"
  if [ -n "$previous" ] && ! cp -al "$previous/." "$to/"; then
    echo "Backups cannot share files on this disk, so this one gets its own copy."
    rm -rf "${to:?}"
    mkdir "$to"
  fi
  list_files "$from" >"$partial/now"
  list_files "$to" >"$partial/before"
  LC_ALL=C comm -13 "$partial/now" "$partial/before" >"$partial/old"
  LC_ALL=C comm -23 "$partial/now" "$partial/before" >"$partial/new"
  # Gone or changed since: only this backup's link is removed.
  while IFS= read -r name; do
    rm -f "${to:?}/${name#* * * }"
  done <"$partial/old"
  # A file the artist deletes while this runs is not missing here.
  while IFS= read -r name; do
    file="${name#* * * }"
    (cd "$from" && cp -p --parents --remove-destination -- "$file" "$to/") || [ ! -e "$from/$file" ] ||
      fail "could not save an upload"
  done <"$partial/new"
  while read -r size _ _ file; do
    [ "$(stat -c %s "$to/$file" 2>/dev/null)" = "$size" ] || [ ! -e "$from/$file" ] ||
      fail "an upload is missing from the backup"
  done <"$partial/new"
  rm -f "$partial/now" "$partial/before" "$partial/old" "$partial/new"
  find "$to" -mindepth 1 -type d -empty -delete
}

# Keeps the 2 newest finished backups and the newest of each of the last
# <days> days, and removes the rest. update.sh backs up before every update,
# so a limit by age alone let ten updates in a day keep ten full backups:
# what is kept depends on the days, not on the updates. The backup just made
# always stays, also when the clock was ahead for the ones before it.
# On top of that, what a restore needs stays: the backup it puts back until it
# is done, and for a week the state it replaced. Neither pushes another one out.
prune_local_backups() {
  local keep_days="$1" just_made="$2" now day name restoring="" position=0 i
  local -A in_window=() day_seen=() safety_window=()
  local -a remove=()
  now="$(date -u +%s)"
  for ((i = 0; i < keep_days; i++)); do
    in_window["$(date -u -d "@$((now - i * 86400))" +%Y-%m-%d)"]=1
  done
  for ((i = 0; i < 7; i++)); do
    safety_window["$(date -u -d "@$((now - i * 86400))" +%Y-%m-%d)"]=1
  done
  # Not for ever: someone may have given up on that restore.
  if [ -n "$(find "$BACKUP_DIR/" -maxdepth 1 -name .restoring -mtime -30)" ]; then
    restoring="$(cat "$BACKUP_DIR/.restoring")"
  fi
  while IFS= read -r name; do
    if ! finished_backup "$name" || [ "$name" = "$restoring" ]; then continue; fi
    day="${name%%T*}"
    if [ -e "$BACKUP_DIR/$name/before-restore" ]; then
      [ -n "${safety_window[$day]:-}" ] || remove+=("$BACKUP_DIR/$name")
      continue
    fi
    # Newest first, so the first backup seen of a day is that day's newest.
    if [ "$position" -ge 2 ] && [ "$name" != "$just_made" ] && { [ -z "${in_window[$day]:-}" ] || [ -n "${day_seen[$day]:-}" ]; }; then
      remove+=("$BACKUP_DIR/$name")
    fi
    day_seen[$day]=1
    position=$((position + 1))
  done < <(backup_names)
  # Everything else here (downloads from Google Cloud by restore.sh, folders
  # left by a backup that was stopped) goes by age, as before.
  while IFS= read -r name; do
    finished_backup "$name" || [ "$name" = "$restoring" ] || remove+=("$BACKUP_DIR/$name")
  done < <(find "$BACKUP_DIR/" -mindepth 1 -maxdepth 1 -type d -mtime +"$keep_days" -printf '%f\n')
  [ "${#remove[@]}" -gt 0 ] || return 0
  echo "Removing ${#remove[@]} older backups"
  rm -rf "${remove[@]}"
}

# A backup never takes the place of another one, nor of the cloud copy that
# restore.sh is about to put back: when this minute has one, this one gets the
# next free minute.
started="$(date -u +%s)"
stamp="$(date -u -d "@$started" +%Y-%m-%dT%H%MZ)"
while [ -e "$BACKUP_DIR/$stamp" ] || [ "$stamp" = "$(basename "${RESTORING:-none}" -cloud)" ]; do
  started=$((started + 60))
  stamp="$(date -u -d "@$started" +%Y-%m-%dT%H%MZ)"
done
target="$BACKUP_DIR/$stamp"
# Backups hold contacts' personal data and encrypted mailbox passwords.
umask 077
mkdir -p "$BACKUP_DIR"
# Written beside the others and moved under its date once finished, so a
# backup that fails half-way is never taken for a good one. A failed step
# ends the script here (set -e) before any old backup is removed.
partial="$(mktemp -d "$BACKUP_DIR/.partial.XXXXXX")"
trap 'rm -rf "$partial"' EXIT

say "Saving the database"
# pg_dump's custom format is compressed and lets restore.sh replace
# everything in one step.
compose exec -T postgres pg_dump -U "$db_user" -d "$db_name" --format=custom \
  >"$partial/database.dump"
[ -s "$partial/database.dump" ] || fail "the database dump is empty"

say "Saving uploaded audio and artwork"
save_uploads "$partial/uploads"

# The encryption key in .env is needed to read the mailbox passwords in the
# database. The off-site copy holds it too, encrypted with the rest.
cp "$REPO_DIR/.env" "$partial/env.backup"

[ -z "${RESTORING:-}" ] || echo "$RESTORING" >"$partial/before-restore"
mv "$partial" "$target"

offsite_status=0
offsite_copy="none"
if offsite_enabled; then
  offsite_copy="google-cloud"
  say "Copying the backup, encrypted, to Google Cloud Storage"
  offsite_upload "$target" "$stamp" || offsite_status=$?
fi

# Not before a restore: what it is about to put back may be old, and when it
# stops half-way, the backup made just now is worth less than those before it.
if [ -z "${RESTORING:-}" ]; then
  say "Keeping the 2 newest backups and the newest of each of the last $keep_days days"
  prune_local_backups "$keep_days" "$stamp"
fi

# When the last backup finished and whether a copy left this server, readable by
# the web app for the admin health screen (deploy/docker-compose.server.yml
# mounts only this folder, never the backups, which hold personal data and the
# .env copy).
if [ "$offsite_status" -eq 0 ]; then
  install -d -m 755 "$STATUS_DIR"
  printf '%s\noff-site: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$offsite_copy" >"$STATUS_DIR/last-backup"
  chmod 644 "$STATUS_DIR/last-backup"
fi

echo "This backup holds $(du -sh "$target" | cut -f1); all backups here take $(du -sh "$BACKUP_DIR" | cut -f1)"
clean_up_disk

if [ "$offsite_status" -ne 0 ]; then
  printf '\n\033[1;31m%s\033[0m\n' "The backup is saved on this server ($target), but copying it to Google Cloud failed: see the error above." >&2
  exit "$BACKUP_OFFSITE_FAILED"
fi
if [ "$offsite_copy" = none ]; then
  echo "LinkTrack keeps its backups only on this server, so losing it loses them too. To send an encrypted copy to Google Cloud, see \"Off-site backups\" in docs/DEPLOY.md."
fi
say "Backup done: $target"
