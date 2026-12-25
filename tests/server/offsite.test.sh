#!/usr/bin/env bash
# Tests the off-site backup copies (scripts/server/offsite.sh) through
# backup.sh and restore.sh, with fake docker, gcloud and gsutil on the PATH.
# Needs Linux (GNU date), bash 4+ and gpg. Run: bash tests/server/offsite.test.sh
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
scripts="$here/../../scripts/server"
tmp="$(mktemp -d)"
trap 'GNUPGHOME="$tmp/gnupg" gpgconf --kill gpg-agent >/dev/null 2>&1 || true; rm -rf "$tmp"' EXIT

real_uid="$(id -u)"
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
    shift
    to="${*: -1}"
    [[ "$to" != gs://* ]] || to="$(path "$to")"
    for from in "${@:1:$#-1}"; do
      # The connection drops at this file; those before it have arrived.
      [[ "$from" == *"${FAKE_DROP_AT:-/nothing}"* ]] && { echo "ERROR: connection reset" >&2; exit 1; }
      [[ "$from" != gs://* ]] || from="$(path "$from")"
      found=no
      for f in $from; do
        [ -f "$f" ] || continue
        found=yes
        cp "$f" "$to"
      done
      [ $found = yes ] || { echo "ERROR: The following URLs matched no objects" >&2; exit 1; }
    done
    [ "${FAKE_FAIL:-}" = size ] && [[ "$to" == "$FAKE_BUCKET"/*.tar.gpg ]] && echo x >>"$to"
    if [ "${FAKE_FAIL:-}" = clock ] && [[ "$to" == *.v2.tar.gpg ]]; then
      echo $(($(cat "$FAKE_CLOCK") + 40 * 86400)) >"$FAKE_CLOCK"
    fi
    # Another server's clean-up, just when the copy goes up.
    if [ "${FAKE_FAIL:-}" = lose ] && [[ "$to" == *.v2.tar.gpg ]]; then
      for f in "$FAKE_BUCKET"/linktrack-file-*; do unlink "$f"; break; done
    fi
    if [ "${FAKE_FAIL:-}" = file-size ] && [ "$to" = "$FAKE_BUCKET/" ]; then
      for f in "$FAKE_BUCKET"/linktrack-file-*; do echo short >"$f"; done
    fi
    exit 0 ;;
  ls)
    long=no
    [ "$2" = -l ] && { long=yes; shift; }
    [ "${FAKE_FAIL:-}" = ls ] && { echo "ERROR: 503 Service Unavailable" >&2; exit 1; }
    pattern="$(path "$2")"
    found=no
    # An empty bucket is an error here, in case the real tool sees it so.
    [[ "$pattern" != */ ]] || pattern="$pattern*"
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
    for url in "$@"; do unlink "$(path "$url")"; done ;;
  *) exit 2 ;;
esac
SH
# The clock stands still, or goes on a minute with every backup or restore when
# CLOCK_MOVES=yes: the result must not depend on where a minute ends.
clock="$tmp/clock"
export FAKE_CLOCK="$clock"
"$(command -v date)" +%s >"$clock"
cat >"$bin/date" <<SH
#!/usr/bin/env bash
now="\$(<"$clock")"
args=(-d "@\$now")
while [ \$# -gt 0 ]; do
  if [ "\$1" = -d ] && [[ "\$2" =~ ^-([0-9]+)\\ days\$ ]]; then
    args=(-d "@\$((now - BASH_REMATCH[1] * 86400))" "\${args[@]:2}")
    shift
  else
    args+=("\$1")
  fi
  shift
done
exec "$(command -v date)" "\${args[@]}"
SH
tick() { [ "${CLOCK_MOVES:-}" != yes ] || echo $(($(cat "$clock") + 60)) >"$clock"; }
cat >"$bin/awk" <<SH
#!/usr/bin/env bash
# A disk that is full for a moment while the list of files is written.
if [ "\${FAKE_AWK_FAILS:-}" = yes ] && [[ "\$*" == *'!= "-"'* ]]; then
  "$(command -v awk)" "\$@" | head -1
  exit 2
fi
exec "$(command -v awk)" "\$@"
SH
cat >"$bin/gpg" <<SH
#!/usr/bin/env bash
# A disk without room for the file being opened.
if [ "\${FAKE_NO_ROOM:-}" = yes ] && [[ "\$*" == *"--output "*opened.tar* ]]; then
  echo "gpg: error writing: No space left on device" >&2
  exit 2
fi
exec "$(command -v gpg)" "\$@"
SH
chmod +x "$bin"/*

# Only the system tools the scripts and this test need, so a real gcloud or
# gsutil on this machine (GitHub's runners have both) never takes part.
sys="$tmp/sys"
mkdir -p "$sys"
for tool in basename bash cat chmod comm cp cut df dirname du env find flock gpg gpgconf grep gzip head ls diff \
  install mkdir mktemp mv od rm sed sha256sum sort stat tail tar tr true unlink wc dd rmdir chown; do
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
# Small groups, so that every test goes through more than one.
export OFFSITE_GROUP_FILES=2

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
  tick
  status=0
  "$repo/scripts/server/backup.sh" >"$tmp/out" 2>&1 || status=$?
  # The folder the last lines name; a backup that failed earlier made none.
  newest="$(grep -oE '[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{4}Z' "$tmp/out" | tail -1 || true)"
}

no_temp_left() { [ -z "$(find "$BACKUP_DIR" -maxdepth 1 -name '.offsite.*')" ]; }
local_backup_ok() { grep -q FAKE-DUMP "$BACKUP_DIR/$newest/database.dump"; }
status_written() { [ -f "$STATUS_DIR/last-backup" ]; }
status_not_written() { [ ! -f "$STATUS_DIR/last-backup" ]; }
status_says() { grep -qx "off-site: $1" "$STATUS_DIR/last-backup"; }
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
check "its status says there is no off-site copy" status_says none
check "its status starts with the time" grep -qE "^[0-9]{4}-[0-9-]+T[0-9:]+Z$" <(head -1 "$STATUS_DIR/last-backup")
check "it says that the backup is only here" grep -q "only on this server" "$tmp/out"
check "a backup without a bucket calls no cloud tool" no_cloud_calls
check "a backup without a bucket uploads nothing" [ "$(objects)" = 0 ]

# --- With a bucket, an encrypted copy is uploaded -----------------------------
write_env "BACKUP_GCS_BUCKET=gs://bucket/" "BACKUP_GCS_PASSPHRASE=$passphrase"
run_backup
uploaded="$bucket_dir/linktrack-backup-$newest.v2.tar.gpg"
check "an off-site backup succeeds" exit_is 0
check "the copy is in the bucket under the backup's date" [ -f "$uploaded" ]
check "the copy is not readable as plain text" lacks FAKE-DUMP "$uploaded"
check "the copy is not a plain tar file" not_tar "$uploaded"
check "the passphrase is never on a command line" lacks "$passphrase" "$FAKE_CALLS"
check "the passphrase is never printed" lacks "$passphrase" "$tmp/out"
check "no temporary files are left" no_temp_left
check "an off-site backup counts as finished" status_written
check "its status says there is an off-site copy" status_says google-cloud
check "it does not say the backup is only here" lacks "only on this server" "$tmp/out"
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
check "gsutil uploads the copy" [ -f "$bucket_dir/linktrack-backup-$newest.v2.tar.gpg" ]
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
find "${bucket_dir:?}" -type f -delete
old="linktrack-backup-$(stamp_days_ago 40).tar.gpg"
recent="linktrack-backup-$(stamp_days_ago 29).tar.gpg"
for f in "$old" "$recent" "linktrack-backup-not-a-date.tar.gpg" "notes.txt"; do echo x >"$bucket_dir/$f"; done
# Only a server that has uploads of its own removes old copies.
early="33333333-3333-4333-8333-333333333333"
mkdir "$FAKE_VOLUME/$early"
echo sound >"$FAKE_VOLUME/$early/dddddddd-dddd-4ddd-8ddd-dddddddddddd.mp3"
run_backup
check "pruning succeeds" exit_is 0
check "a copy older than the limit is removed" [ ! -f "$bucket_dir/$old" ]
check "a copy within the limit is kept" [ -f "$bucket_dir/$recent" ]
check "a file with another name is kept" [ -f "$bucket_dir/linktrack-backup-not-a-date.tar.gpg" ]
check "a file outside the backups is kept" [ -f "$bucket_dir/notes.txt" ]
check "the new copy is kept" [ -f "$bucket_dir/linktrack-backup-$newest.v2.tar.gpg" ]
rm -rf "${FAKE_VOLUME:?}/${early:?}"
find "${bucket_dir:?}" -name 'linktrack-*' ! -name "$recent" ! -name '*not-a-date*' -delete

# --- Each upload is sent once ---------------------------------------------------
write_env "BACKUP_GCS_BUCKET=bucket" "BACKUP_GCS_PASSPHRASE=$passphrase" "BACKUP_GCS_KEEP_DAYS=30"
find "${bucket_dir:?}" -type f -delete
artist=11111111-1111-4111-8111-111111111111
song=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa
second=bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb
mkdir -p "$FAKE_VOLUME/$artist"
chmod 750 "$FAKE_VOLUME/$artist"
head -c 300000 /dev/urandom >"$FAKE_VOLUME/$artist/$song.wav"
chmod 600 "$FAKE_VOLUME/$artist/$song.wav"
# As the real root, also with the owner the app has.
[ "$real_uid" -ne 0 ] || chown -R 1001:1001 "$FAKE_VOLUME/$artist"
files() { find "$bucket_dir" -type f -name 'linktrack-file-*' -printf '%f\n' | sort; }
nights() { find "$bucket_dir" -type f -name 'linktrack-backup-*.tar.gpg' | wc -l | tr -d ' '; }
sent() { grep "gs://bucket/$" "$FAKE_CALLS" | grep -o "group/linktrack-file-" | wc -l | tr -d " "; }
# Moves tonight's copy to an earlier night, with its list.
make_older() {
  moved="$(stamp_days_ago "$1")"
  for f in "$bucket_dir/linktrack-backup-$newest".*; do mv "$f" "${f/$newest/$moved}"; done
}
run_backup
check "the first night succeeds" exit_is 0
check "it sends the song by itself" [ "$(files | wc -l | tr -d ' ')" = 1 ]
check "its name does not say whose it is" lacks "$artist" <(files)
check "nor does any other name or the plain list" lacks "$artist" <(ls "$bucket_dir"; cat "$bucket_dir"/*.files)
check "it is encrypted" not_tar "$bucket_dir/$(files)"
check "the night's copy no longer holds it" [ "$(wc -c <"$bucket_dir/linktrack-backup-$newest.v2.tar.gpg")" -lt 100000 ]
check "no temporary files are left" no_temp_left
make_older 2
two_days="$moved"
head -c 200000 /dev/urandom >"$FAKE_VOLUME/$artist/$second.flac"
run_backup
check "the second night succeeds" exit_is 0
check "it sends only the new song" [ "$(sent)" = 1 ]
check "the first song is not sent again" lacks "$song.*gs://bucket/$" "$FAKE_CALLS"
check "both are in the bucket" [ "$(files | wc -l | tr -d ' ')" = 2 ]
run_backup
check "a night without new songs sends none" [ "$(sent)" = 0 ]

# --- Uploads that stop half-way ------------------------------------------------
third=cccccccc-cccc-4ccc-8ccc-cccccccccccc
head -c 100000 /dev/urandom >"$FAKE_VOLUME/$artist/$third.mp3"
FAKE_DROP_AT="$third" run_backup
check "a dropped connection exits with 3" exit_is 3
check "and leaves no copy that lacks a file" [ ! -e "$bucket_dir/linktrack-backup-$newest.v2.tar.gpg" ]
run_backup
check "the next night sends the missing file" grep -q "$third" <(files)
unlink "$bucket_dir/$(files | grep "$third")"
FAKE_FAIL=file-size run_backup
check "a file that arrives incomplete exits with 3" exit_is 3
FAKE_FAIL="" run_backup
check "and is sent again the next night" [ "$(wc -c <"$bucket_dir/$(files | grep "$third")")" -gt 100000 ]
check "like every other incomplete one" [ "$(wc -c <"$bucket_dir/$(files | grep "$song")")" -gt 300000 ]

# --- Files no copy needs are removed, never any other ----------------------------
make_older 20
deleted="$FAKE_VOLUME/$artist/$song.wav"
cp -p "$deleted" "$tmp/song.wav"
unlink "$deleted"
run_backup
check "a deleted song stays while a kept copy needs it" grep -q "$song" <(files)
list="$bucket_dir/linktrack-backup-$moved.files"
check "the test finds the older copy's list" [ -f "$list" ]
mv "$list" "$tmp/lost.files"
# Now only the copy of 2 days ago says it needs the song, and it goes too.
for f in "$bucket_dir/linktrack-backup-$two_days".*; do unlink "$f"; done
run_backup
check "when a copy's list is missing, nothing is removed" grep -q "$song" <(files)
check "and the backup says so" grep -q "could not tell which files" "$tmp/out"
mv "$tmp/lost.files" "$list"
newest="$moved"
make_older 31
# Every other copy that needs the song goes, so that only the old one is left.
for f in "$bucket_dir"/*.files; do
  if [ "$f" != "$bucket_dir/linktrack-backup-$moved.files" ] && grep -q "$song" "$f"; then
    rm -f "${f:?}" "${f%.files}.v2.tar.gpg"
  fi
done
FAKE_FAIL="ls" run_backup
check "a bucket that cannot be listed exits with 3" exit_is 3
check "and loses nothing" grep -q "$song" <(files)
run_backup
check "the pruning night succeeds" exit_is 0
check "the old copy is gone" [ "$(find "$bucket_dir" -name "*$moved*" | wc -l | tr -d ' ')" = 0 ]
check "and the deleted song with it" lacks "$song" <(files)
check "songs still in use stay" grep -q "$second" <(files)

# --- A bucket or a disk that fails while old files are looked for ---------------
extra=dddddddd-dddd-4ddd-8ddd-dddddddddddd
echo short >"$FAKE_VOLUME/$artist/$extra.mp3"
run_backup
make_older 3
unlink "$FAKE_VOLUME/$artist/$extra.mp3"
FAKE_DROP_AT="$moved.files" run_backup
check "a list that cannot be downloaded removes nothing" grep -q "$extra" <(files)
check "and the backup says so" grep -q "could not tell which files" "$tmp/out"
mv "$bucket_dir/linktrack-backup-$moved.v2.tar.gpg" "$tmp/kept-copy"
run_backup
check "a list without its copy, as during another backup, still counts" grep -q "$extra" <(files)
mv "$tmp/kept-copy" "$bucket_dir/linktrack-backup-$moved.v2.tar.gpg"
nights_before="$(nights)"
FAKE_AWK_FAILS=yes run_backup
check "a list that could not be written exits with 3" exit_is 3
check "and makes no copy" [ "$(nights)" -le "$nights_before" ]
FAKE_FAIL="lose" run_backup
check "a file that goes missing in the bucket meanwhile exits with 3" exit_is 3
run_backup
check "and is sent again" exit_is 0

# --- A server without uploads never cleans up a bucket that has them ------------
mv "$FAKE_VOLUME" "$tmp/away"
mkdir "$FAKE_VOLUME"
# A stray file is no upload.
echo x >"$FAKE_VOLUME/.keep"
[ ! -e "$bucket_dir/linktrack-backup-$newest.files" ] || make_older 40
ancient="$moved"
run_backup
check "a backup of an empty server succeeds" exit_is 0
check "it keeps even a copy past its days" [ -f "$bucket_dir/linktrack-backup-$ancient.v2.tar.gpg" ]
check "and every file" grep -q "$second" <(files)
check "and says so" grep -q "This server has no uploads, but the bucket may hold some" "$tmp/out"
# Copies from 1.5 and older hold their uploads themselves.
mkdir "$tmp/aside"
mv "$bucket_dir"/* "$tmp/aside/"
from_1_5="linktrack-backup-$(stamp_days_ago 45).tar.gpg"
echo old >"$bucket_dir/$from_1_5"
run_backup
check "nor does it remove an old copy that may be the last one with uploads" [ -f "$bucket_dir/$from_1_5" ]
rm -rf "${bucket_dir:?}"
mv "$tmp/aside" "$bucket_dir"
unlink "$FAKE_VOLUME/.keep"
rmdir "$FAKE_VOLUME"
mv "$tmp/away" "$FAKE_VOLUME"

# --- Another passphrase ---------------------------------------------------------
before_change="$(files | wc -l | tr -d ' ')"
passphrase="a new passphrase, twenty chars"
write_env "BACKUP_GCS_BUCKET=bucket" "BACKUP_GCS_PASSPHRASE=$passphrase"
rm -f "$bucket_dir/linktrack-backup-$newest".*
run_backup
check "a backup with a new passphrase succeeds" exit_is 0
check "it sends every file again" [ "$(files | wc -l | tr -d ' ')" = $((before_change + 2)) ]
check "and says why" grep -q "passphrase is new" "$tmp/out"
run_backup
check "but only once" [ "$(sent)" = 0 ]

# --- A clock that is set right during a backup ----------------------------------
mkdir "$tmp/aside"
cp -p "$bucket_dir"/* "$tmp/aside/"
clock_before="$(cat "$clock")"
FAKE_FAIL=clock run_backup
check "a backup during which the clock jumps succeeds" exit_is 0
check "and never removes itself" [ -f "$bucket_dir/linktrack-backup-$newest.v2.tar.gpg" ]
check "nor its list" [ -f "$bucket_dir/linktrack-backup-$newest.files" ]
echo "$clock_before" >"$clock"
rm -rf "${bucket_dir:?}"
mv "$tmp/aside" "$bucket_dir"

# --- Files that did not come from the app ----------------------------------------
cp -a "$FAKE_VOLUME/$artist" "$FAKE_VOLUME/22222222-2222-4222-8222-222222222222"
echo spaced >"$FAKE_VOLUME/ a name with spaces "
run_backup
check "a copied folder and odd names do not stop the backup" exit_is 0
mkdir "$FAKE_VOLUME/$early"
mv "$FAKE_VOLUME/22222222-2222-4222-8222-222222222222/$second.flac" "$FAKE_VOLUME/$early/"
run_backup
check "nor does a song that moved to another folder" exit_is 0
check "which is sent again for its new place" [ "$(sent)" = 1 ]

# --- Everything lost: a new server, and the files from the bucket ----------------
picture() { (cd "$1" && find . -mindepth 1 -printf '%P %y %m %U\n' | sort && find . -type f -printf '%P %T@\n' | sort && find . -type f -exec cat {} + | wc -c && find . -type f | sort | while IFS= read -r f; do sha256sum "$f"; done); }
picture "$FAKE_VOLUME" >"$tmp/before-loss"
make_older 31
lost_stamp="$moved"
unlink "$FAKE_VOLUME/$artist/$second.flac"
unlink "$FAKE_VOLUME/$artist/$third.mp3"
bucket_before="$(ls "$bucket_dir")"
find "${FAKE_VOLUME:?}" -mindepth 1 -delete
find "${BACKUP_DIR:?}" -mindepth 1 -delete
tick
status=0
echo RESTORE | "$repo/scripts/server/restore.sh" --cloud "$lost_stamp" >"$tmp/out" 2>&1 || status=$?
check "the restore on a new server succeeds" exit_is 0
check "every file is back, with its folder, permissions and time" diff "$tmp/before-loss" <(picture "$FAKE_VOLUME")
check "a restore removes nothing from the bucket, however old" [ -z "$(comm -23 <(echo "$bucket_before") <(ls "$bucket_dir"))" ]
# The object of a song in the copy that is put back.
of_copy() { grep -e "-${artist%%-*}-$1" "$bucket_dir/linktrack-backup-$lost_stamp.files"; }
mv "$bucket_dir/$(of_copy "$second")" "$tmp/second-object"
tick
status=0
echo RESTORE | "$repo/scripts/server/restore.sh" --cloud "$lost_stamp" >"$tmp/out" 2>&1 || status=$?
check "a file missing from the bucket does not stop the rest" exit_is 0
mv "$FAKE_VOLUME/$artist/$third.mp3" "$tmp/third"
: >"$FAKE_CALLS"
status=0
echo RESTORE | FAKE_NO_ROOM=yes "$repo/scripts/server/restore.sh" --cloud "$lost_stamp" >"$tmp/full" 2>&1 || status=$?
check "a full disk is not taken for damaged files" grep -q "Is the disk full" "$tmp/full"
check "and stops the restore" [ "$status" -ne 0 ]
check "before anything is replaced" lacks pg_restore "$FAKE_CALLS"
mv "$tmp/third" "$FAKE_VOLUME/$artist/$third.mp3"
check "but is named before anything is replaced" grep -q "1 of the .* files of this copy are missing" "$tmp/out"
check "the others are back" [ -f "$FAKE_VOLUME/$artist/$third.mp3" ]
printf 'XXXX' | dd of="$bucket_dir/$(of_copy "$third")" bs=1 seek=5000 conv=notrunc 2>/dev/null
tick
status=0
echo RESTORE | "$repo/scripts/server/restore.sh" --cloud "$lost_stamp" >"$tmp/out" 2>&1 || status=$?
check "a damaged file does not stop the rest either" exit_is 0
check "and is named" grep -q "  $artist/$third.mp3" "$tmp/out"
check "and no half of it is put back" [ ! -e "$FAKE_VOLUME/$artist/$third.mp3" ]
check "the file inside the copy is back" [ -f "$FAKE_VOLUME/track.mp3" ]
# An object that holds another file than its name says.
cp "$tmp/second-object" "$bucket_dir/$(of_copy "$third")"
: >"$FAKE_CALLS"
tick
status=0
echo RESTORE | "$repo/scripts/server/restore.sh" --cloud "$lost_stamp" >"$tmp/out" 2>&1 || status=$?
check "a file under a wrong name stops the restore" [ "$status" -ne 0 ]
check "and says why" grep -q "not the ones this copy lists" "$tmp/out"
check "before anything is replaced" lacks pg_restore "$FAKE_CALLS"
unlink "$bucket_dir/$(of_copy "$third")"
run_backup

# --- Restore from a copy in the bucket ----------------------------------------
# From yesterday: a copy from this very minute has to wait.
yesterday="$newest"
make_older 1
cloud_stamp="$moved"
time_before="$(stat -c %y "$FAKE_VOLUME/track.mp3")"
echo "added later" >"$FAKE_VOLUME/later.mp3"
rm -rf "${BACKUP_DIR:?}/${yesterday:?}"
status=0
"$repo/scripts/server/restore.sh" --cloud >"$tmp/out" 2>&1 || status=$?
check "restore lists the copies without an error" exit_is 0
check "restore lists the copies in the bucket" grep -qx "$cloud_stamp" "$tmp/out"

write_env "BACKUP_GCS_BUCKET=bucket" "BACKUP_GCS_PASSPHRASE=a different passphrase here"
tick
status=0
echo RESTORE | "$repo/scripts/server/restore.sh" --cloud "$cloud_stamp" >"$tmp/out" 2>&1 || status=$?
check "a wrong passphrase stops the restore" [ "$status" -ne 0 ]
check "a wrong passphrase says so" grep -q "could not decrypt" "$tmp/out"
check "a wrong passphrase restores nothing" lacks pg_restore "$FAKE_CALLS"

# A new server: its own ENCRYPTION_KEY, and the bucket settings added by hand.
write_env "BACKUP_GCS_BUCKET=bucket" "BACKUP_GCS_PASSPHRASE=$passphrase"
sed -i 's/^ENCRYPTION_KEY=.*/ENCRYPTION_KEY=new-server-key/' "$repo/.env"
: >"$FAKE_CALLS"
tick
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
tick
status=0
echo RESTORE | "$repo/scripts/server/restore.sh" --cloud "$older" >"$tmp/out" 2>&1 || status=$?
check "a copy in the old format restores" exit_is 0
check "with its uploads" grep -q FAKE-UPLOADS "$FAKE_VOLUME/track.mp3"
check "and nothing else" [ ! -e "$FAKE_VOLUME/later.mp3" ]

echo "All $passed off-site backup checks passed."
