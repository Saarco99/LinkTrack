#!/usr/bin/env bash
# Tests the off-site backup copies (scripts/server/offsite.sh) through
# backup.sh and restore.sh, with fake docker, gcloud and gsutil on the PATH.
# Needs Linux (GNU date), bash 4+ and gpg. Run: bash tests/server/offsite.test.sh
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
scripts="$here/../../scripts/server"
tmp="$(mktemp -d)"
trap 'GNUPGHOME="$tmp/gnupg" gpgconf --kill gpg-agent >/dev/null 2>&1 || true; rm -rf "$tmp"' EXIT

passed=0
check() {
  local what="$1"
  shift
  if "$@"; then
    passed=$((passed + 1))
  else
    echo "FAIL: $what" >&2
    echo "--- output of the last run:" >&2
    cat "$tmp/out" >&2 || true
    exit 1
  fi
}

passphrase="correct horse battery staple 42"
bucket_dir="$tmp/bucket"
bin="$tmp/bin"
mkdir -p "$bin" "$tmp/gnupg"
chmod 700 "$tmp/gnupg"

# --- Fakes --------------------------------------------------------------------
cat >"$bin/id" <<'SH'
#!/usr/bin/env bash
echo 0
SH
cat >"$bin/journalctl" <<'SH'
#!/usr/bin/env bash
exit 0
SH
cat >"$bin/docker" <<'SH'
#!/usr/bin/env bash
echo "docker $*" >>"$FAKE_CALLS"
case "$*" in
  *pg_dump*) echo "FAKE-DUMP contact ada@example.com" ;;
  "volume inspect"*) echo "$FAKE_VOLUME" ;;
  *pg_restore*) cat >/dev/null ;;
esac
SH
# One fake for both: gcloud gets "storage" first, gsutil gets "-q".
cat >"$bin/gcloud" <<'SH'
#!/usr/bin/env bash
echo "$(basename "$0") $*" >>"$FAKE_CALLS"
[ "${1:-}" = storage ] || [ "${1:-}" = -q ] || exit 2
shift
path() { echo "$FAKE_BUCKET/${1#gs://*/}"; }
case "$1" in
  cp)
    [ "${FAKE_FAIL:-}" = cp ] && { echo "ERROR: 403 Forbidden" >&2; exit 1; }
    if [[ "$2" == gs://* ]]; then cp "$(path "$2")" "$3"; else cp "$2" "$(path "$3")"; fi
    [ "${FAKE_FAIL:-}" = size ] && [[ "$3" == gs://* ]] && echo x >>"$(path "$3")"
    exit 0 ;;
  ls)
    long=no
    [ "$2" = -l ] && { long=yes; shift; }
    pattern="$(path "$2")"
    found=no
    for f in $pattern; do
      [ -f "$f" ] || continue
      found=yes
      url="gs://bucket/${f#"$FAKE_BUCKET"/}"
      if [ $long = yes ]; then printf '%10s  2026-12-22T03:30:00Z  %s\n' "$(wc -c <"$f")" "$url"; else echo "$url"; fi
    done
    [ $found = yes ] || { echo "ERROR: One or more URLs matched no objects." >&2; exit 1; }
    [ $long = no ] || echo "TOTAL: some objects" ;;
  rm)
    shift
    for url in "$@"; do rm "$(path "$url")"; done ;;
  *) exit 2 ;;
esac
SH
chmod +x "$bin"/*

# Only the system tools the scripts and this test need, so a real gcloud or
# gsutil on this machine (GitHub's runners have both) never takes part.
sys="$tmp/sys"
mkdir -p "$sys"
for tool in true awk basename bash cat chmod comm cp cut date df dirname du env find flock gpg gpgconf grep gzip \
  install mkdir mktemp mv rm sed sort stat tail tar tr wc; do
  ln -s "$(type -P "$tool")" "$sys/$tool"
done
export PATH="$bin:$sys" FAKE_CALLS="$tmp/calls" FAKE_BUCKET="$bucket_dir" FAKE_VOLUME="$tmp/volume"
mkdir "$FAKE_VOLUME"
echo FAKE-UPLOADS >"$FAKE_VOLUME/track.mp3"
chmod 640 "$FAKE_VOLUME/track.mp3"

# A copy of the scripts in a fake checkout, with its own .env.
repo="$tmp/repo"
mkdir -p "$repo/scripts/server" "$bucket_dir"
cp "$scripts"/*.sh "$repo/scripts/server/"
export BACKUP_DIR="$tmp/backups" STATUS_DIR="$tmp/status"

write_env() {
  {
    echo "ENCRYPTION_KEY=server-key"
    echo "BACKUP_KEEP_DAYS=3"
    printf '%s\n' "$@"
  } >"$repo/.env"
}

run_backup() {
  : >"$FAKE_CALLS"
  rm -f "$STATUS_DIR/last-backup"
  status=0
  "$repo/scripts/server/backup.sh" >"$tmp/out" 2>&1 || status=$?
  # The folder the last lines name; a backup that failed earlier made none.
  newest="$(grep -oE '[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{4}Z' "$tmp/out" | tail -1 || true)"
}

no_temp_left() { [ -z "$(find "$BACKUP_DIR" -maxdepth 1 -name '.offsite.*')" ]; }
local_backup_ok() { grep -q FAKE-DUMP "$BACKUP_DIR/$newest/database.dump"; }
status_written() { [ -f "$STATUS_DIR/last-backup" ]; }
status_not_written() { [ ! -f "$STATUS_DIR/last-backup" ]; }
no_cloud_calls() { ! grep -qE '^(gcloud|gsutil) ' "$FAKE_CALLS"; }
exit_is() { [ "$status" -eq "$1" ]; }
lacks() { ! grep -aq -- "$1" "$2"; }
not_tar() { ! tar -tf "$1" >/dev/null 2>&1; }
objects() { find "$bucket_dir" -type f -name 'linktrack-backup-*' | wc -l | tr -d ' '; }
stamp_days_ago() { date -u -d "-$1 days" +%Y-%m-%dT%H%MZ; }

# --- Without a bucket, nothing leaves the server ------------------------------
write_env
run_backup
check "a backup without a bucket succeeds" exit_is 0
check "a backup without a bucket is saved" local_backup_ok
check "a backup without a bucket counts as finished" status_written
check "a backup without a bucket calls no cloud tool" no_cloud_calls
check "a backup without a bucket uploads nothing" [ "$(objects)" = 0 ]

# --- With a bucket, an encrypted copy is uploaded -----------------------------
write_env "BACKUP_GCS_BUCKET=gs://bucket/" "BACKUP_GCS_PASSPHRASE=$passphrase"
run_backup
uploaded="$bucket_dir/linktrack-backup-$newest.tar.gpg"
check "an off-site backup succeeds" exit_is 0
check "the copy is in the bucket under the backup's date" [ -f "$uploaded" ]
check "the copy is not readable as plain text" lacks FAKE-DUMP "$uploaded"
check "the copy is not a plain tar file" not_tar "$uploaded"
check "the passphrase is never on a command line" lacks "$passphrase" "$FAKE_CALLS"
check "the passphrase is never printed" lacks "$passphrase" "$tmp/out"
check "no temporary files are left" no_temp_left
check "an off-site backup counts as finished" status_written
mkdir "$tmp/opened"
GNUPGHOME="$tmp/gnupg" gpg --batch --quiet --pinentry-mode loopback --passphrase-fd 3 \
  --decrypt "$uploaded" 3<<<"$passphrase" | tar -C "$tmp/opened" -xf -
check "the passphrase opens the copy" grep -q FAKE-DUMP "$tmp/opened/database.dump"
check "the copy holds the uploads" grep -q FAKE-UPLOADS "$tmp/opened/uploads/track.mp3"
check "the copy holds the .env" grep -q ENCRYPTION_KEY=server-key "$tmp/opened/env.backup"

# --- gsutil when gcloud is missing ---------------------------------------------
mv "$bin/gcloud" "$bin/gsutil"
rm -f "$uploaded"
run_backup
check "gsutil is used when gcloud is missing" grep -q '^gsutil -q cp ' "$FAKE_CALLS"
check "gsutil uploads the copy" [ -f "$bucket_dir/linktrack-backup-$newest.tar.gpg" ]
mv "$bin/gsutil" "$bin/gcloud"

# --- A failed upload keeps the local backup ----------------------------------
FAKE_FAIL="cp" run_backup
check "a failed upload exits with 3" exit_is 3
check "a failed upload keeps the local backup" local_backup_ok
check "a failed upload says so" grep -q "copying it to Google Cloud failed" "$tmp/out"
check "a failed upload does not count as finished" status_not_written
check "a failed upload leaves no temporary files" no_temp_left

FAKE_FAIL="size" run_backup
check "an incomplete upload exits with 3" exit_is 3
check "an incomplete upload says why" grep -q "bytes, but" "$tmp/out"

write_env "BACKUP_GCS_BUCKET=bucket"
run_backup
check "a bucket without a passphrase exits with 3" exit_is 3
check "a bucket without a passphrase keeps the local backup" local_backup_ok
check "a bucket without a passphrase uploads nothing" no_cloud_calls

# --- Old copies are pruned, nothing else ---------------------------------------
write_env "BACKUP_GCS_BUCKET=bucket" "BACKUP_GCS_PASSPHRASE=$passphrase" "BACKUP_GCS_KEEP_DAYS=30"
rm -f "$bucket_dir"/*
old="linktrack-backup-$(stamp_days_ago 40).tar.gpg"
recent="linktrack-backup-$(stamp_days_ago 29).tar.gpg"
for f in "$old" "$recent" "linktrack-backup-not-a-date.tar.gpg" "notes.txt"; do echo x >"$bucket_dir/$f"; done
run_backup
check "pruning succeeds" exit_is 0
check "a copy older than the limit is removed" [ ! -f "$bucket_dir/$old" ]
check "a copy within the limit is kept" [ -f "$bucket_dir/$recent" ]
check "a file with another name is kept" [ -f "$bucket_dir/linktrack-backup-not-a-date.tar.gpg" ]
check "a file outside the backups is kept" [ -f "$bucket_dir/notes.txt" ]
check "the new copy is kept" [ -f "$bucket_dir/linktrack-backup-$newest.tar.gpg" ]

# --- Restore from a copy in the bucket ----------------------------------------
# From yesterday: a copy from this very minute has to wait.
cloud_stamp="$(stamp_days_ago 1)"
mv "$bucket_dir/linktrack-backup-$newest.tar.gpg" "$bucket_dir/linktrack-backup-$cloud_stamp.tar.gpg"
time_before="$(stat -c %y "$FAKE_VOLUME/track.mp3")"
echo "added later" >"$FAKE_VOLUME/later.mp3"
rm -rf "${BACKUP_DIR:?}/$newest"
status=0
"$repo/scripts/server/restore.sh" --cloud >"$tmp/out" 2>&1 || status=$?
check "restore lists the copies without an error" exit_is 0
check "restore lists the copies in the bucket" grep -qx "$cloud_stamp" "$tmp/out"

write_env "BACKUP_GCS_BUCKET=bucket" "BACKUP_GCS_PASSPHRASE=a different passphrase here"
status=0
echo RESTORE | "$repo/scripts/server/restore.sh" --cloud "$cloud_stamp" >"$tmp/out" 2>&1 || status=$?
check "a wrong passphrase stops the restore" [ "$status" -ne 0 ]
check "a wrong passphrase says so" grep -q "could not decrypt" "$tmp/out"
check "a wrong passphrase restores nothing" lacks pg_restore "$FAKE_CALLS"

# A new server: its own ENCRYPTION_KEY, and the bucket settings added by hand.
write_env "BACKUP_GCS_BUCKET=bucket" "BACKUP_GCS_PASSPHRASE=$passphrase"
sed -i 's/^ENCRYPTION_KEY=.*/ENCRYPTION_KEY=new-server-key/' "$repo/.env"
: >"$FAKE_CALLS"
status=0
printf 'yes\nRESTORE\n' | "$repo/scripts/server/restore.sh" --cloud "$cloud_stamp" >"$tmp/out" 2>&1 || status=$?
check "a restore from the bucket succeeds" exit_is 0
check "the copy is unpacked next to the local backups" grep -q FAKE-DUMP "$BACKUP_DIR/$cloud_stamp-cloud/database.dump"
check "restore puts the database back" grep -q pg_restore "$FAKE_CALLS"
check "restore puts the uploads back" grep -q FAKE-UPLOADS "$FAKE_VOLUME/track.mp3"
check "restore keeps each upload's permissions" [ "$(stat -c %a "$FAKE_VOLUME/track.mp3")" = 640 ]
check "restore keeps each upload's exact time, so the next backup shares it" [ "$(stat -c %y "$FAKE_VOLUME/track.mp3")" = "$time_before" ]
check "restore removes what the copy did not have" [ ! -e "$FAKE_VOLUME/later.mp3" ]
check "restore puts the backup's key in .env" grep -qx ENCRYPTION_KEY=server-key "$repo/.env"
check "restore keeps the old .env" grep -qx ENCRYPTION_KEY=new-server-key "$repo/.env.before-restore"
check "restore keeps the other settings" grep -qx BACKUP_GCS_BUCKET=bucket "$repo/.env"
check "no temporary files are left after a restore" no_temp_left

# A copy made before uploads were saved as files.
write_env "BACKUP_GCS_BUCKET=bucket" "BACKUP_GCS_PASSPHRASE=$passphrase"
older="$(stamp_days_ago 5)"
mkdir "$tmp/older"
echo FAKE-DUMP >"$tmp/older/database.dump"
cp "$repo/.env" "$tmp/older/env.backup"
tar -C "$FAKE_VOLUME" -czf "$tmp/older/uploads.tar.gz" .
tar -C "$tmp/older" -cf - database.dump uploads.tar.gz env.backup |
  GNUPGHOME="$tmp/gnupg" gpg --batch --quiet --pinentry-mode loopback --passphrase-fd 3 \
    --symmetric --output "$bucket_dir/linktrack-backup-$older.tar.gpg" 3<<<"$passphrase"
echo "added later" >"$FAKE_VOLUME/later.mp3"
status=0
echo RESTORE | "$repo/scripts/server/restore.sh" --cloud "$older" >"$tmp/out" 2>&1 || status=$?
check "a copy in the old format restores" exit_is 0
check "with its uploads" grep -q FAKE-UPLOADS "$FAKE_VOLUME/track.mp3"
check "and nothing else" [ ! -e "$FAKE_VOLUME/later.mp3" ]

echo "All $passed off-site backup checks passed."
