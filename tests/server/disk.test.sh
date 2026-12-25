#!/usr/bin/env bash
# Tests that the server's disk use stays bounded across updates: which local
# backups backup.sh keeps, and how clean_up_disk (scripts/server/common.sh)
# caps the Docker build cache. Fake docker and a fake clock on the PATH.
# Needs Linux (GNU date and find) and bash 4+. Run: bash tests/server/disk.test.sh
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
scripts="$here/../../scripts/server"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

passed=0
check() {
  local what="$1"
  shift
  if "$@"; then
    passed=$((passed + 1))
  else
    echo "FAIL: $what" >&2
    echo "--- backups: $(backups | tr '\n' ' ')" >&2
    echo "--- output of the last run:" >&2
    cat "$tmp/out" >&2 || true
    exit 1
  fi
}

bin="$tmp/bin"
mkdir -p "$bin"
real_date="$(command -v date)"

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
  *pg_dump*)
    [ "${FAKE_FAIL:-}" = dump ] && { echo "pg_dump: error: connection refused" >&2; exit 1; }
    echo "FAKE-DUMP" ;;
  "volume inspect"*)
    [ "${FAKE_FAIL:-}" = uploads ] && { echo "Error: no such volume" >&2; exit 1; }
    echo "$FAKE_VOLUME" ;;
  *"builder prune"*--max-used-space*)
    # Docker without the buildx plugin knows only --keep-storage.
    [ "${FAKE_OLD_DOCKER:-}" = yes ] && { echo "unknown flag: --max-used-space" >&2; exit 125; }
    ;;
esac
SH
# The clock: FAKE_NOW (seconds since 1970) is "now". Dates given with -d are
# left alone, so "date -d @<seconds>" still works.
cat >"$bin/date" <<SH
#!/usr/bin/env bash
if [ -n "\${FAKE_NOW:-}" ]; then
  for arg in "\$@"; do
    case "\$arg" in -d* | --date*) exec "$real_date" "\$@" ;; esac
  done
  exec "$real_date" -d "@\$FAKE_NOW" "\$@"
fi
exec "$real_date" "\$@"
SH
chmod +x "$bin"/*
export PATH="$bin:$PATH" FAKE_CALLS="$tmp/calls" FAKE_VOLUME="$tmp/volume"
mkdir "$FAKE_VOLUME"
echo FAKE-UPLOADS >"$FAKE_VOLUME/track.mp3"

repo="$tmp/repo"
mkdir -p "$repo/scripts/server"
cp "$scripts"/*.sh "$repo/scripts/server/"
export BACKUP_DIR="$tmp/backups" STATUS_DIR="$tmp/status"

write_env() {
  {
    echo "ENCRYPTION_KEY=server-key"
    printf '%s\n' "$@"
  } >"$repo/.env"
}

# at "2026-12-20 03:30": sets the fake clock.
at() { FAKE_NOW="$("$real_date" -u -d "$1" +%s)"; export FAKE_NOW; }

run_backup() {
  : >"$FAKE_CALLS"
  status=0
  "$repo/scripts/server/backup.sh" >"$tmp/out" 2>&1 || status=$?
}

backups() { find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -printf '%f\n' 2>/dev/null | sort; }
count() { backups | wc -l | tr -d ' '; }
has() { [ -d "$BACKUP_DIR/$1" ]; }
lacks() { [ ! -e "$BACKUP_DIR/$1" ]; }
complete() { grep -q FAKE-DUMP "$BACKUP_DIR/$1/database.dump" && grep -q FAKE-UPLOADS "$BACKUP_DIR/$1/uploads/track.mp3"; }
exit_is() { [ "$status" -eq "$1" ]; }
called() { grep -qF -- "$1" "$FAKE_CALLS"; }
lacks_status() { [ "$(cat "$STATUS_DIR/last-backup")" != "$1" ]; }
not_called() { ! grep -qF -- "$1" "$FAKE_CALLS"; }

# --- A busy day of updates keeps a bounded number of backups ------------------
write_env "BACKUP_KEEP_DAYS=3"
for day in 15 16 17 18 19 20; do
  at "2026-12-$day 03:30"
  run_backup
  check "the nightly backup on the ${day}th succeeds" exit_is 0
done
# Ten updates on the 20th, each with its own backup.
for hour in 10 11 12 13 14 15 16 17 18 19; do
  at "2026-12-20 $hour:05"
  run_backup
  check "the backup before the $hour:05 update succeeds" exit_is 0
done
check "ten updates in a day keep 3 days plus the 2 newest, not every backup" [ "$(count)" = 4 ]
check "the newest backup is kept" has 2026-12-20T1905Z
check "the backup before it is kept" has 2026-12-20T1805Z
check "the newest backup is complete" complete 2026-12-20T1905Z
check "the newest backup of the day before is kept" has 2026-12-19T0330Z
check "the newest backup of two days before is kept" has 2026-12-18T0330Z
check "older updates of the same day are removed" lacks 2026-12-20T1005Z
check "the nightly backup of the busy day is removed once newer ones exist" lacks 2026-12-20T0330Z
check "a backup from 3 days before is removed" lacks 2026-12-17T0330Z
check "a backup from 5 days before is removed" lacks 2026-12-15T0330Z
check "no unfinished backup folder is left" [ -z "$(find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -name '.*')" ]

# Another busy day does not add to it.
for hour in 08 09 10 11 12 13; do
  at "2026-12-21 $hour:00"
  run_backup
done
check "a second busy day stays at the same number of backups" [ "$(count)" = 4 ]
check "the second busy day keeps its two newest" has 2026-12-21T1300Z
check "the second busy day keeps its next newest" has 2026-12-21T1200Z
check "the newest of the busy day before is kept" has 2026-12-20T1905Z
check "the newest of two days before is kept" has 2026-12-19T0330Z

# --- A failed backup never removes the last good one --------------------------
before="$(backups)"
at "2027-01-30 03:30"
FAKE_FAIL=dump run_backup
check "a failed database dump fails the backup" [ "$status" -ne 0 ]
check "a failed backup removes no backup, even weeks later" [ "$(backups)" = "$before" ]
check "a failed backup leaves no half-written folder" [ -z "$(find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -name '.*')" ]
check "a failed backup does not count as finished" lacks_status 2027-01-30T03:30:00Z

FAKE_FAIL=uploads run_backup
check "a failed uploads copy fails the backup" [ "$status" -ne 0 ]
check "a failed uploads copy removes no backup" [ "$(backups)" = "$before" ]
check "a failed uploads copy leaves no half-written folder" [ -z "$(find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -name '.*')" ]

# Weeks later, one good backup: it and the last good one before it stay.
run_backup
check "a backup weeks later succeeds" exit_is 0
check "it keeps the new backup" has 2027-01-30T0330Z
check "it keeps the last good backup before it, however old" has 2026-12-21T1300Z
check "it removes the rest, outside the days kept" [ "$(count)" = 2 ]

# --- Folders that are not finished backups ------------------------------------
write_env "BACKUP_KEEP_DAYS=3"
at "2027-02-10 03:30"
run_backup
# Left by an older version after a failed backup: newer by name, but empty.
mkdir -p "$BACKUP_DIR/2027-02-10T0400Z"
echo partial >"$BACKUP_DIR/2027-02-10T0400Z/database.dump"
at "2027-02-10 05:00"
run_backup
check "an unfinished folder does not count as one of the 2 newest" has 2027-02-10T0330Z
check "the new backup is kept next to it" has 2027-02-10T0500Z
check "a recent unfinished folder is left alone" has 2027-02-10T0400Z
# Downloaded by restore.sh --cloud, and an unfinished folder, both old. Their
# age comes from the file times (the real clock), as find reads it.
mkdir -p "$BACKUP_DIR/2027-01-01T0330Z-cloud" "$BACKUP_DIR/2027-02-11T0330Z-cloud" "$BACKUP_DIR/.partial.old"
touch -d "-10 days" "$BACKUP_DIR/2027-01-01T0330Z-cloud" "$BACKUP_DIR/.partial.old" "$BACKUP_DIR/2027-02-10T0400Z"
echo keep >"$BACKUP_DIR/notes.txt"
touch -d "-40 days" "$BACKUP_DIR/notes.txt"
at "2027-02-11 03:30"
run_backup
check "an old cloud download is removed" lacks 2027-01-01T0330Z-cloud
check "a recent cloud download is kept" has 2027-02-11T0330Z-cloud
check "an old unfinished folder is removed" lacks 2027-02-10T0400Z
check "an old leftover temporary folder is removed" lacks .partial.old
check "a file in the backup folder is left alone" [ -f "$BACKUP_DIR/notes.txt" ]

# --- BACKUP_KEEP_DAYS=0 keeps only the 2 newest -------------------------------
write_env "BACKUP_KEEP_DAYS=0"
at "2027-02-11 04:00"
run_backup
check "with 0 days kept, a backup still succeeds" exit_is 0
check "with 0 days kept, only the 2 newest backups stay" [ "$(backups | grep -c '^20.*Z$')" = 2 ]
check "with 0 days kept, the newest stays" has 2027-02-11T0400Z
check "with 0 days kept, the one before it stays" has 2027-02-11T0330Z

write_env "BACKUP_KEEP_DAYS=three"
run_backup
check "BACKUP_KEEP_DAYS that is not a number stops the backup" [ "$status" -ne 0 ]
check "BACKUP_KEEP_DAYS that is not a number says why" grep -q "BACKUP_KEEP_DAYS must be a number" "$tmp/out"

# --- Two backups in the same minute -------------------------------------------
write_env "BACKUP_KEEP_DAYS=3"
at "2027-02-12 03:30"
run_backup
run_backup
check "a second backup in the same minute succeeds" exit_is 0
check "a second backup in the same minute replaces the first, complete" complete 2027-02-12T0330Z
check "a second backup in the same minute leaves no nested folder" [ -z "$(find "$BACKUP_DIR/2027-02-12T0330Z" -mindepth 1 -type d ! -name uploads)" ]

# --- The build cache is capped by size, not age -------------------------------
run_backup
check "the build cache is capped by size" called "builder prune -af --max-used-space 3gb"
check "the build cache is no longer pruned by age" not_called "until=24h"
FAKE_OLD_DOCKER=yes run_backup
check "older Docker falls back to --keep-storage" called "builder prune -af --keep-storage 3gb"
check "older Docker still finishes the backup" exit_is 0

echo "All $passed disk checks passed."
