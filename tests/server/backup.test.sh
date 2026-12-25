#!/usr/bin/env bash
# Tests that backup.sh keeps each upload once, shared by all backups, and that
# restore.sh gives back exactly what was there. Real files in a folder that
# stands in for the uploads volume; docker and the clock are fakes.
# Needs Linux (GNU tools) and bash 4+. Run: bash tests/server/backup.test.sh
# As root it also checks that files keep their owner.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
scripts="$here/../../scripts/server"
tmp="$(mktemp -d)"
trap 'rm -rf "${tmp:?}"' EXIT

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

bin="$tmp/bin"
live="$tmp/volume"
mkdir -p "$bin" "$live"
real_date="$(command -v date)"
real_cp="$(command -v cp)"
real_uid="$(id -u)"

# --- Fakes --------------------------------------------------------------------
cat >"$bin/id" <<'SH'
#!/usr/bin/env bash
echo 0
SH
cat >"$bin/journalctl" <<'SH'
#!/usr/bin/env bash
exit 0
SH
# The database is one text file.
cat >"$bin/docker" <<'SH'
#!/usr/bin/env bash
echo "docker $*" >>"$FAKE_CALLS"
case "$*" in
  "volume inspect"*) echo "$FAKE_VOLUME" ;;
  *pg_dump*)
    [ -z "${FAKE_WAIT:-}" ] || read -r _ <"$FAKE_WAIT"
    cat "$FAKE_DATABASE" ;;
  *pg_restore*) cat >"$FAKE_DATABASE" ;;
  *"run --rm"*) echo "the uploads are read and written directly" >&2; exit 1 ;;
esac
SH
cat >"$bin/date" <<SH
#!/usr/bin/env bash
for arg in "\$@"; do
  case "\$arg" in -d* | --date*) exec "$real_date" "\$@" ;; esac
done
exec "$real_date" -d "@\$FAKE_NOW" "\$@"
SH
# Loses a file at the moment it is copied, or has no room for it, when asked to.
cat >"$bin/cp" <<SH
#!/usr/bin/env bash
case "\$*" in
  *--parents*"\${FAKE_GONE:-/nothing}"*) unlink "\${FAKE_VOLUME:?}/\${FAKE_GONE:?}" ;;
  *--parents*"\${FAKE_SKIP:-/nothing}"*) exit 0 ;;
  *--parents*"\${FAKE_FULL:-/nothing}"*) echo "cp: No space left on device" >&2; exit 1 ;;
  *" -t $live "*) [ "\${FAKE_NO_ROOM:-}" = yes ] && { echo "cp: No space left on device" >&2; exit 1; } ;;
  *-al*) [ "\${FAKE_NO_LINKS:-}" = yes ] && { echo "cp: Operation not permitted" >&2; exit 1; } ;;
esac
exec "$real_cp" "\$@"
SH
chmod +x "$bin"/*
export PATH="$bin:$PATH" FAKE_CALLS="$tmp/calls" FAKE_VOLUME="$live" FAKE_DATABASE="$tmp/database"

repo="$tmp/repo"
mkdir -p "$repo/scripts/server"
"$real_cp" "$scripts"/*.sh "$repo/scripts/server/"
export BACKUP_DIR="$tmp/backups" STATUS_DIR="$tmp/status"
printf 'ENCRYPTION_KEY=server-key\nBACKUP_KEEP_DAYS=3\n' >"$repo/.env"

at() { FAKE_NOW="$("$real_date" -u -d "$1" +%s)"; export FAKE_NOW; }
run_backup() {
  : >"$FAKE_CALLS"
  status=0
  "$repo/scripts/server/backup.sh" >"$tmp/out" 2>&1 || status=$?
}
run_restore() {
  : >"$FAKE_CALLS"
  status=0
  echo RESTORE | "$repo/scripts/server/restore.sh" "$1" >"$tmp/out" 2>&1 || status=$?
}
exit_is() { [ "$status" -eq "$1" ]; }
failed() { [ "$status" -ne 0 ]; }
backup() { echo "$BACKUP_DIR/$1"; }
inode() { stat -c %i "$1"; }
same_file() { [ "$(inode "$1")" = "$(inode "$2")" ]; }
other_file() { ! same_file "$1" "$2"; }
# Every file and folder with its mode and owner, and each file's time and content.
picture() {
  (
    cd "$1"
    find . -mindepth 1 -printf '%P %y %m %U:%G\n' | sort
    find . -type f -printf '%P %T@\n' | sort
    find . -type f -exec sha256sum {} + | sort -k2
  )
}
# The old format kept times to the second.
is_as_to_the_second() { diff <(picture "$1" | sed -E 's/\.[0-9]{10}$//') <(sed -E 's/\.[0-9]{10}$//' "$2") >&2; }
is_as() { diff <(picture "$1") "$2" >&2; }
lacks() { ! grep -q -- "$1" "$2"; }
no_leftovers() { [ -z "$(find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -name '.*' ! -name .lock)" ]; }
empty_live() { find "${live:?}" -mindepth 1 -delete; }

# --- What the app keeps -------------------------------------------------------
artist=11111111-1111-4111-8111-111111111111
other=22222222-2222-4222-8222-222222222222
mkdir -p "$live/$artist" "$live/$other" "$live/.marked/$artist"
head -c 3000000 /dev/urandom >"$live/$artist/one.wav"
head -c 2000000 /dev/urandom >"$live/$artist/two.mp3"
head -c 1000 /dev/urandom >"$live/$other/logo.png"
echo marked >"$live/.marked/$artist/copy.wav"
echo half >"$live/$artist/three.mp3.encoding"
echo half >"$live/$artist/four.wav.part"
chmod 600 "$live/$artist/one.wav"
chmod 750 "$live/$artist"
[ "$real_uid" -ne 0 ] || chown -R 1001:1001 "$live"
chmod 755 "$live"
echo "one track" >"$FAKE_DATABASE"

# --- One copy, shared by all backups ------------------------------------------
at "2026-12-20 03:30"
run_backup
first=2026-12-20T0330Z
check "the first backup succeeds" exit_is 0
check "it saves the database" grep -qx "one track" "$(backup $first)/database.dump"
check "it saves the uploads as files" cmp "$live/$artist/one.wav" "$(backup $first)/uploads/$artist/one.wav"
check "it is never the app's own file" other_file "$live/$artist/one.wav" "$(backup $first)/uploads/$artist/one.wav"
check "it leaves out marked copies" [ ! -e "$(backup $first)/uploads/.marked" ]
check "it leaves out files still being made" [ -z "$(find "$(backup $first)" -name '*.encoding' -o -name '*.part')" ]
find "${live:?}" \( -path '*/.marked*' -o -name '*.encoding' -o -name '*.part' \) -delete
picture "$live" >"$tmp/first-live"

# The next night: one new file, one deleted, one artist gone.
head -c 500000 /dev/urandom >"$live/$artist/new.flac"
unlink "$live/$artist/two.mp3"
find "${live:?}/${other:?}" -delete
at "2026-12-21 03:30"
echo "two tracks" >"$FAKE_DATABASE"
run_backup
second=2026-12-21T0330Z
picture "$live" >"$tmp/second-live"
check "the second backup succeeds" exit_is 0
check "it shares the file both nights have" same_file "$(backup $first)/uploads/$artist/one.wav" "$(backup $second)/uploads/$artist/one.wav"
check "it is as the app's folder was that night" is_as "$(backup $second)/uploads" "$tmp/second-live"
check "the first is still as it was" is_as "$(backup $first)/uploads" "$tmp/first-live"
used="$(du -s --block-size=1000 "$BACKUP_DIR" | cut -f1)"
check "both together use the space of one, plus what is new ($used kB)" [ "$used" -lt 5800 ]

# The app never does this, but a backup must not depend on it.
head -c 3000000 /dev/urandom >"$live/$artist/one.wav"
at "2026-12-21 04:30"
run_backup
third=2026-12-21T0430Z
check "a file that changed is copied again" cmp "$live/$artist/one.wav" "$(backup $third)/uploads/$artist/one.wav"
check "and the backup before keeps the old one" is_as "$(backup $second)/uploads" "$tmp/second-live"

# --- Removing old backups harms no newer one ----------------------------------
picture "$live" >"$tmp/third-live"
for day in 22 23 24 25; do
  at "2026-12-$day 03:30"
  run_backup
done
check "the first backup is gone by now" [ ! -e "$(backup $first)" ]
check "the newest is complete" is_as "$(backup 2026-12-25T0330Z)/uploads" "$tmp/third-live"

# --- A backup that goes wrong -------------------------------------------------
picture "$BACKUP_DIR" >"$tmp/backups-before"
echo new >"$live/$artist/late.mp3"
at "2026-12-26 03:30"
FAKE_FULL=late.mp3 run_backup
check "a full disk fails the backup" failed
check "and changes no earlier backup" is_as "$BACKUP_DIR" "$tmp/backups-before"
check "and leaves nothing half-written" no_leftovers
FAKE_SKIP=late.mp3 run_backup
check "a file that did not arrive in the backup fails it" failed
check "and leaves nothing half-written either" no_leftovers
FAKE_GONE="$artist/late.mp3" run_backup
check "a file deleted during the backup does not fail it" exit_is 0
check "and is not in it" [ ! -e "$(backup 2026-12-26T0330Z)/uploads/$artist/late.mp3" ]
at "2026-12-26 04:30"
FAKE_NO_LINKS=yes run_backup
check "a disk without hard links still gets a backup" exit_is 0
check "with every file in it" is_as "$(backup 2026-12-26T0430Z)/uploads" "$tmp/third-live"

# --- Everything lost, and put back --------------------------------------------
echo "before the loss" >"$FAKE_DATABASE"
at "2026-12-27 03:30"
run_backup
good=2026-12-27T0330Z
picture "$live" >"$tmp/good-live"
root_before="$(stat -c '%a %u' "$live")"
empty_live
mkdir "$live/$other"
echo wrong >"$live/$other/wrong.mp3"
echo "damaged" >"$FAKE_DATABASE"
at "2026-12-27 12:00"
run_restore $good
check "the restore succeeds" exit_is 0
check "every file is back, with its folder, mode, owner and time" is_as "$live" "$tmp/good-live"
check "the database is back" grep -qx "before the loss" "$FAKE_DATABASE"
check "the uploads folder itself still belongs to the app" [ "$(stat -c '%a %u' "$live")" = "$root_before" ]
check "the state before the restore was saved" grep -qx wrong "$(backup 2026-12-27T1200Z)/uploads/$other/wrong.mp3"
check "the app does not write into the backup" other_file "$live/$artist/one.wav" "$(backup $good)/uploads/$artist/one.wav"
echo changed >>"$live/$artist/one.wav"
check "a file changed after the restore stays right in the backup" is_as "$(backup $good)/uploads" "$tmp/good-live"

# The safety backup of a restore removes older ones, never the one asked for.
printf 'ENCRYPTION_KEY=server-key\nBACKUP_KEEP_DAYS=0\n' >"$repo/.env"
at "2026-12-28 12:00"
run_restore $good
check "the older of the two backups kept can be restored" exit_is 0
check "with its files" is_as "$live" "$tmp/good-live"

# The same for one the owner keeps under another name, however old it is.
cp -al "$(backup $good)" "$(backup before-move)"
touch -d "-9 days" "$(backup before-move)"
empty_live
at "2026-12-28 12:20"
run_restore before-move
check "an old backup under another name can be restored" exit_is 0
check "with its files" is_as "$live" "$tmp/good-live"
check "and is still there" [ -f "$(backup before-move)/database.dump" ]

# No backup ever takes the place of another one from the same minute.
at "2026-12-28 12:40"
run_backup
echo "damaged" >"$FAKE_DATABASE"
run_restore 2026-12-28T1240Z
check "a backup from this very minute can be restored" exit_is 0
check "with its database" grep -qx "before the loss" "$FAKE_DATABASE"
check "the state before it gets the next minute" grep -qx damaged "$(backup 2026-12-28T1241Z)/database.dump"

# A restore that stops half-way says what to do, and can be run again at any
# time: at once, or after the nights that follow.
printf 'ENCRYPTION_KEY=server-key\nBACKUP_KEEP_DAYS=3\n' >"$repo/.env"
at "2026-12-28 12:50"
echo "worth keeping" >"$FAKE_DATABASE"
FAKE_NO_ROOM=yes run_restore 2026-12-28T1240Z
check "a restore without room fails" failed
check "and says that the app is stopped and to run it again" grep -q "run the same command again" "$tmp/out"
FAKE_NO_ROOM=yes run_restore 2026-12-28T1240Z
at "2026-12-28 12:55"
FAKE_NO_ROOM=yes run_restore 2026-12-28T1240Z
kept_state="$(backup 2026-12-28T1250Z)/database.dump"
check "the state before it is saved" grep -qx "worth keeping" "$kept_state"
at "2026-12-28 18:00"
run_backup
for day in "12-29" "12-30" "12-31" "01-01" "01-02"; do
  at "$([ "${day%-*}" = 12 ] && echo 2026 || echo 2027)-$day 03:30"
  run_backup
done
check "nights later it is still there" grep -qx "worth keeping" "$kept_state"
check "and so is the backup to put back" [ -f "$(backup 2026-12-28T1240Z)/database.dump" ]
check "while others went" [ ! -e "$(backup 2026-12-29T0330Z)" ]
at "2027-01-02 12:00"
run_restore 2026-12-28T1240Z
check "running it again puts everything back" is_as "$live" "$tmp/good-live"
check "and the database" grep -qx "before the loss" "$FAKE_DATABASE"
check "and leaves nothing half-written" no_leftovers
at "2027-01-05 03:30"
run_backup
check "after a week the state before it goes" [ ! -e "$(backup 2026-12-28T1250Z)" ]
check "and the backup that was put back" [ ! -e "$(backup 2026-12-28T1240Z)" ]
check "the one from three days ago does not" [ -f "$(backup 2027-01-02T1200Z)/database.dump" ]

# --- One at a time ------------------------------------------------------------
at "2027-01-05 12:46"
mkfifo "$tmp/go"
: >"$FAKE_CALLS"
FAKE_WAIT="$tmp/go" "$repo/scripts/server/backup.sh" >"$tmp/slow" 2>&1 &
slow=$!
until grep -q pg_dump "$FAKE_CALLS"; do sleep 0.1; done
at "2027-01-05 12:47"
LOCK_WAIT_SECONDS=1 run_backup
check "one that waits too long does nothing" failed
check "and says why" grep -q "still running" "$tmp/out"
status=0
"$repo/scripts/server/restore.sh" >"$tmp/out" 2>&1 || status=$?
check "the list of backups does not wait" exit_is 0
"$repo/scripts/server/backup.sh" >"$tmp/out" 2>&1 &
second_run=$!
sleep 1
check "a second backup waits for the first" [ ! -e "$(backup 2027-01-05T1247Z)" ]
check "and says so" grep -q "Waiting for another backup or restore" "$tmp/out"
echo go >"$tmp/go"
wait $slow
wait $second_run
check "then both are there" [ -f "$(backup 2027-01-05T1246Z)/database.dump" ]
check "the second too" [ -f "$(backup 2027-01-05T1247Z)/database.dump" ]
mkfifo "$tmp/answer"
"$repo/scripts/server/restore.sh" 2027-01-05T1246Z <"$tmp/answer" >"$tmp/slow" 2>&1 &
slow=$!
exec 7>"$tmp/answer"
until grep -q "is lost" "$tmp/slow"; do sleep 0.1; done
at "2027-01-05 12:48"
LOCK_WAIT_SECONDS=1 run_backup
check "a question nobody answers holds up no backup" exit_is 0
exec 7>&-
wait $slow || true
# A restore that waits for a backup, which would remove what it puts back.
"$real_cp" -a "$live" "$tmp/live-before"
oldest="$(find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -name '20*' -printf '%f\n' | sort | head -1)"
printf 'ENCRYPTION_KEY=server-key\nBACKUP_KEEP_DAYS=0\n' >"$repo/.env"
rm -f "$(backup "$oldest")/before-restore"
at "2027-01-05 12:55"
: >"$FAKE_CALLS"
FAKE_WAIT="$tmp/go" "$repo/scripts/server/backup.sh" >"$tmp/slow" 2>&1 &
slow=$!
until grep -q pg_dump "$FAKE_CALLS"; do sleep 0.1; done
echo RESTORE | "$repo/scripts/server/restore.sh" "$oldest" >"$tmp/out" 2>&1 &
second_run=$!
until grep -q "Waiting for another" "$tmp/out"; do sleep 0.1; done
echo go >"$tmp/go"
wait $slow
status=0
wait $second_run || status=$?
check "a running backup does not remove what a waiting restore puts back" exit_is 0
empty_live
"$real_cp" -a "$tmp/live-before/." "$live/"
printf 'ENCRYPTION_KEY=server-key\nBACKUP_KEEP_DAYS=3\n' >"$repo/.env"
check "the web app cannot reach the lock" [ -z "$(find "$STATUS_DIR" -name '*lock*')" ]
check "only the owner can open it" [ "$(stat -c %a "$BACKUP_DIR/.lock")" = 600 ]

# --- Owners and permissions, and another disk -----------------------------------
at "2027-01-06 12:50"
run_backup
chmod 640 "$live/$artist/one.wav"
picture "$live" >"$tmp/mode-live"
at "2027-01-06 12:51"
run_backup
check "changed permissions are saved" is_as "$(backup 2027-01-06T1251Z)/uploads" "$tmp/mode-live"
check "the backup before keeps the old ones" is_as "$(backup 2027-01-06T1250Z)/uploads" "$tmp/good-live"
chmod 600 "$live/$artist/one.wav"
ln -s "$BACKUP_DIR" "$tmp/linked"
real_backups="$BACKUP_DIR"
at "2027-01-06 12:52"
run_backup
BACKUP_DIR="$tmp/linked"
at "2027-01-06 12:53"
run_backup
BACKUP_DIR="$real_backups"
check "backups behind a link to another disk share files too" same_file "$(backup 2027-01-06T1252Z)/uploads/$artist/one.wav" "$(backup 2027-01-06T1253Z)/uploads/$artist/one.wav"

# --- A clock that was ahead ----------------------------------------------------
at "2027-02-01 03:30"
run_backup
at "2027-02-02 03:30"
run_backup
at "2027-01-06 13:00"
run_backup
check "a backup never removes itself" [ -f "$(backup 2027-01-06T1300Z)/database.dump" ]
rm -rf "${BACKUP_DIR:?}"/2027-02-*

# --- Backups made before this ------------------------------------------------
printf 'ENCRYPTION_KEY=server-key\nBACKUP_KEEP_DAYS=3\n' >"$repo/.env"
old=2027-01-05T1800Z
mkdir "$(backup $old)"
echo "old format" >"$(backup $old)/database.dump"
tar -C "$live" -czf "$(backup $old)/uploads.tar.gz" .
empty_live
at "2027-01-06 13:00"
run_restore $old
check "a backup in the old format restores" exit_is 0
check "with its files" is_as_to_the_second "$live" "$tmp/good-live"
check "and its database" grep -qx "old format" "$FAKE_DATABASE"

# --- No uploads yet -----------------------------------------------------------
empty_live
at "2027-01-07 03:30"
run_backup
check "a server without uploads gets a backup" exit_is 0
at "2027-01-07 04:30"
echo wrong >"$live/wrong.mp3"
run_restore 2027-01-07T0330Z
check "and a restore of it" exit_is 0
check "empties the uploads" [ -z "$(find "$live" -mindepth 1)" ]
export FAKE_VOLUME="$tmp/not-there"
at "2027-01-07 05:30"
run_backup
check "a missing uploads folder fails the backup" failed
check "and says so" grep -q "cannot find the uploads" "$tmp/out"

echo "All $passed backup checks passed."
