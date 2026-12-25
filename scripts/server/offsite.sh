# shellcheck shell=bash
# Off-site copies of the backups, in a Google Cloud Storage bucket. Sourced by
# backup.sh and restore.sh after common.sh, and only used when
# BACKUP_GCS_BUCKET is set in .env. docs/DEPLOY.md, "Off-site backups".
#
# Everything is encrypted with BACKUP_GCS_PASSPHRASE before it leaves the
# server. Without that passphrase nobody can read a copy, us included. The
# bucket holds:
#   linktrack-key-<key>.gpg                says that files with <key> in their
#                                          name open with this passphrase
#   linktrack-file-<key>-<folder>-<id>-<size>-<time>-<owner>.gpg
#                                          one upload, sent once and shared by
#                                          every copy that needs it. The folder
#                                          is the start of the workspace's random
#                                          id: files of one artist can be told
#                                          to belong together, not whose they
#                                          are. The owner is the app's user on
#                                          the server, with the permissions.
#   linktrack-READ-ME.txt                  what this is, not secret
#   linktrack-backup-<date>.v2.tar.gpg     one copy: the database, the .env and
#                                          the list of its uploads
#   linktrack-backup-<date>.files          the names of the linktrack-file-
#                                          objects that copy needs, not secret
#   linktrack-backup-<date>.tar.gpg        a copy made by LinkTrack 1.5 or
#                                          older, with its uploads inside
# A copy goes up after its list and its files, so every copy is complete.
#
# The functions run in subshells, so fail() inside them ends only the function.

# The nightly run gets systemd's short PATH, and Google's Ubuntu images keep
# gcloud in /snap/bin. Those folders are only added when the PATH has neither
# tool, so a tool already on the PATH is the one used.
if ! command -v gcloud >/dev/null 2>&1 && ! command -v gsutil >/dev/null 2>&1; then
  PATH="$PATH:/snap/bin:/usr/lib/google-cloud-sdk/bin"
fi

OFFSITE_PREFIX="linktrack-backup-"
OFFSITE_SUFFIX=".v2.tar.gpg"
OFFSITE_LIST_SUFFIX=".files"
OFFSITE_OLD_SUFFIX=".tar.gpg"
OFFSITE_FILE_PREFIX="linktrack-file-"
OFFSITE_KEY_PREFIX="linktrack-key-"
# How the app names an upload (src/server/storage/uploads.ts). Anything else in
# the uploads folder travels inside the copy itself.
OFFSITE_UPLOAD_RE='^([0-9a-f]{8})[0-9a-f-]{28}/([0-9a-f-]{36})\.[a-z0-9]+$'
# Files go up and come down in groups, so they need little room on the disk.
OFFSITE_GROUP_FILES="${OFFSITE_GROUP_FILES:-100}"
OFFSITE_GROUP_BYTES=500000000
OFFSITE_STAMP_RE="$BACKUP_STAMP_RE"

offsite_bucket() {
  local bucket
  bucket="$(env_value BACKUP_GCS_BUCKET)"
  bucket="${bucket#gs://}"
  printf '%s' "${bucket%/}"
}

offsite_enabled() { [ -n "$(offsite_bucket)" ]; }

# gcloud storage where it exists, else the older gsutil. Both take the same
# cp, ls -l and rm used here.
gcs() {
  if command -v gcloud >/dev/null 2>&1; then
    gcloud storage "$@"
  elif command -v gsutil >/dev/null 2>&1; then
    gsutil -q "$@"
  else
    echo "Neither gcloud nor gsutil is installed." >&2
    return 127
  fi
}

# Checks the settings and tools, and puts the passphrase in $passphrase.
offsite_ready() {
  bucket="$(offsite_bucket)"
  [[ "$bucket" =~ ^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$ ]] ||
    fail "BACKUP_GCS_BUCKET in .env is not a bucket name (for example my-linktrack-backups)"
  passphrase="$(env_value BACKUP_GCS_PASSPHRASE)"
  [ "${#passphrase}" -ge 16 ] ||
    fail "BACKUP_GCS_PASSPHRASE in .env is missing or shorter than 16 characters. Backups hold personal data and are only copied encrypted. docs/DEPLOY.md shows how to make one."
  command -v gpg >/dev/null || fail "gpg is not installed. Install it with: sudo apt-get install -y gnupg"
  command -v gcloud >/dev/null || command -v gsutil >/dev/null ||
    fail "the Google Cloud CLI (gcloud) is not installed. Google's Ubuntu images include it; see docs/DEPLOY.md"
}

# gpg with a throwaway home, so nothing is added to root's keyring. The
# passphrase goes in on file descriptor 3, never on a command line that ps shows.
offsite_gpg() {
  GNUPGHOME="$work/gnupg" gpg --batch --yes --quiet --no-symkey-cache \
    --pinentry-mode loopback --passphrase-fd 3 "$@" 3<<<"$passphrase"
}

offsite_finish() {
  [ -n "${work:-}" ] || return 0
  GNUPGHOME="$work/gnupg" gpgconf --kill gpg-agent >/dev/null 2>&1 || true
  rm -rf "$work"
}

offsite_workdir() {
  mkdir -p "$BACKUP_DIR"
  work="$(mktemp -d "$BACKUP_DIR/.offsite.XXXXXX")" || fail "cannot make a temporary folder in $BACKUP_DIR"
  mkdir -m 700 "$work/gnupg"
}

# Our objects in the bucket, "<name> <bytes>", from `ls -l` ("<bytes>  <date>
# <url>"). The whole bucket is listed because a pattern that matches nothing is
# an error, which looks the same as a bucket that cannot be read.
offsite_remote() {
  gcs ls -l "gs://$bucket/" </dev/null |
    awk '$NF ~ /^gs:/ { n = split($NF, part, "/"); if (part[n] ~ /^linktrack-/) print part[n], $1 }'
}

# Reads list_files and prints "<object name><tab><upload>", with "-" as the
# name of a file that travels inside the copy: one the app did not make, or a
# second one that would get the same object name.
offsite_objects() {
  local line rest size time owner name object
  local -A seen=()
  while IFS= read -r line; do
    size="${line%% *}" rest="${line#* }"
    time="${rest%% *}" rest="${rest#* }"
    owner="${rest%% *}" name="${rest#* }"
    object=-
    if [[ "$name" =~ $OFFSITE_UPLOAD_RE ]]; then
      object="$OFFSITE_FILE_PREFIX$key-${BASH_REMATCH[1]}-${BASH_REMATCH[2]}-$size-${time/./}-$owner.gpg"
      if [ -n "${seen[$object]:-}" ]; then object=-; else seen["$object"]=1; fi
    fi
    printf '%s\t%s\n' "$object" "$name"
  done
}

# The size of the upload in an object's name; the object is always larger.
offsite_plain_size() {
  # After the prefix, a key of 16, a folder of 8 and an id of 36, each with a dash.
  local rest="${1:$((${#OFFSITE_FILE_PREFIX} + 17 + 9 + 37))}"
  printf '%s' "${rest%%-*}"
}

offsite_encrypt() {
  offsite_gpg --symmetric --cipher-algo AES256 --s2k-digest-algo SHA512 --compress-algo none --output "$1"
}

# Puts in $key the name for files made with this passphrase. Files that are in
# the bucket are not sent again, so after a change of passphrase they must not
# pass for files the new one opens. A marker that opens tells which key it is.
offsite_find_key() {
  local object known=no
  while read -r object _ <&4; do
    [[ "$object" =~ ^${OFFSITE_KEY_PREFIX}([0-9a-f]{16})\.gpg$ ]] || continue
    key="${BASH_REMATCH[1]}"
    known=yes
    gcs cp "gs://$bucket/$object" "$work/key.gpg" </dev/null || fail "could not read from gs://$bucket"
    if [ "$(offsite_gpg --decrypt "$work/key.gpg" 2>/dev/null)" = "linktrack $key" ]; then return 0; fi
  done 4<"$work/remote"
  if [ "$known" = yes ]; then
    echo "The passphrase is new, so every file is sent again. Copies made before need the old passphrase."
  fi
  key="$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')"
  [[ "$key" =~ ^[0-9a-f]{16}$ ]] || fail "could not make a key name"
  printf 'linktrack %s\n' "$key" | offsite_encrypt "$work/key.gpg" || fail "could not encrypt"
  gcs cp "$work/key.gpg" "gs://$bucket/$OFFSITE_KEY_PREFIX$key.gpg" || offsite_upload_failed
}

offsite_upload_failed() {
  fail "could not upload to gs://$bucket. Check that the VM may write to the bucket (docs/DEPLOY.md, Off-site backups)."
}

lines() { wc -l <"$1" | tr -d ' '; }

offsite_send_group() {
  gcs cp "$work"/group/* "gs://$bucket/" </dev/null || offsite_upload_failed
  rm -rf "${work:?}/group"
  mkdir "$work/group"
}

# offsite_send_files <uploads folder>: sends what the bucket does not have yet.
offsite_send_files() {
  local object name bytes=0 count=0
  local -A remote=() sent=()
  local -a broken=()
  while read -r object bytes; do remote["$object"]="$bytes"; done <"$work/remote"
  mkdir "$work/group" || fail "no room for a temporary folder"
  bytes=0
  while IFS=$'\t' read -r object name <&4; do
    [ "$object" != - ] || continue
    [ "${remote[$object]:-0}" -le "$(offsite_plain_size "$object")" ] || continue
    # With its folder, so that both get their owner and permissions back.
    tar -C "$1" --format=posix --no-recursion -cf - -- "${name%/*}" "$name" |
      offsite_encrypt "$work/group/$object" || fail "could not encrypt an upload"
    sent["$object"]="$(stat -c %s "$work/group/$object")"
    bytes=$((bytes + sent[$object]))
    count=$((count + 1))
    if [ "$count" -ge "$OFFSITE_GROUP_FILES" ] || [ "$bytes" -ge "$OFFSITE_GROUP_BYTES" ]; then
      offsite_send_group
      bytes=0
      count=0
    fi
  done 4<"$work/objects"
  [ "$count" -eq 0 ] || offsite_send_group
  if [ "${#sent[@]}" -gt 0 ]; then
    remote=()
    offsite_remote >"$work/remote" || fail "could not list gs://$bucket"
    while read -r object bytes; do remote["$object"]="$bytes"; done <"$work/remote"
    for object in "${!sent[@]}"; do
      [ "${remote[$object]:-0}" = "${sent[$object]}" ] || broken+=("$object")
    done
    if [ "${#broken[@]}" -gt 0 ]; then
      # So that the next night sends them again.
      for object in "${broken[@]}"; do
        [ -z "${remote[$object]:-}" ] || gcs rm "gs://$bucket/$object" </dev/null || true
      done
      fail "${#broken[@]} files did not arrive complete in the bucket"
    fi
  fi
  echo "Sent ${#sent[@]} new files, encrypted"
}

# offsite_upload <backup folder> <date>: encrypts the backup, uploads it,
# checks the bucket holds all of it, then prunes old copies.
offsite_upload() (
  set -o pipefail
  offsite_ready
  keep_days="$(env_value BACKUP_GCS_KEEP_DAYS)"
  keep_days="${keep_days:-30}"
  if ! [[ "$keep_days" =~ ^[1-9][0-9]*$ ]]; then
    fail "BACKUP_GCS_KEEP_DAYS must be a number of days, 1 or more"
  fi

  trap offsite_finish EXIT
  offsite_workdir
  name="$OFFSITE_PREFIX$2$OFFSITE_SUFFIX"
  file="$work/$name"
  url="gs://$bucket/$name"

  # "|| fail" after every step: this runs behind ||, where set -e is off.
  # First, so that the bucket is never empty when it is listed: that could look
  # like a bucket that cannot be read.
  printf '%s\n' "Encrypted backups of LinkTrack. The copies share the linktrack-file- objects:" \
    "do not delete any by hand. Restore with scripts/server/restore.sh --cloud." \
    >"$work/linktrack-READ-ME.txt" || fail "no room for a temporary file"
  gcs cp "$work/linktrack-READ-ME.txt" "gs://$bucket/linktrack-READ-ME.txt" || offsite_upload_failed
  offsite_remote >"$work/remote" || fail "could not list gs://$bucket"
  key=""
  offsite_find_key

  list_files "$1/uploads" >"$work/uploads.list" || fail "could not read the backup"
  offsite_objects <"$work/uploads.list" >"$work/objects" || fail "could not read the backup"
  list="$work/$OFFSITE_PREFIX$2$OFFSITE_LIST_SUFFIX"
  awk -F '\t' '$1 != "-" { print $1 }' "$work/objects" >"$list" || fail "could not write the list of files"
  awk -F '\t' '$1 == "-" { print "uploads/" substr($0, 3) }' "$work/objects" >"$work/others" ||
    fail "could not write the list of files"
  if [ "$(lines "$work/uploads.list")" != "$(lines "$work/objects")" ] ||
    [ "$(lines "$work/objects")" -ne $(($(lines "$list") + $(lines "$work/others"))) ]; then
    fail "the list of files is incomplete"
  fi
  # The folders of those that travel inside, for their owner and permissions.
  awk -F / '{ folder = $1; for (i = 2; i < NF; i++) { folder = folder "/" $i; if (!seen[folder]++) print folder } }' \
    "$work/others" >"$work/folders" || fail "could not write the list of files"

  # The list goes before the files and the files before the copy, so that no
  # clean-up removes what this copy needs, and every copy there is complete. A
  # copy from this same minute goes first, or it would have the wrong list.
  if grep -q "^$name " "$work/remote"; then
    gcs rm "$url" || fail "could not replace the copy of this minute"
  fi
  gcs cp "$list" "gs://$bucket/${list##*/}" || offsite_upload_failed
  offsite_send_files "$1/uploads"

  # Straight from tar into gpg: no unencrypted copy is written on the way.
  tar -cf - --format=posix -C "$1" database.dump env.backup -C "$work" uploads.list objects \
    -C "$1" --no-recursion --verbatim-files-from -T "$work/folders" -T "$work/others" |
    offsite_encrypt "$file" || fail "could not encrypt the backup"
  gcs cp "$file" "$url" || offsite_upload_failed
  local_size="$(wc -c <"$file" | tr -d ' ')"
  offsite_remote >"$work/remote" || fail "could not list gs://$bucket"
  remote_size="$(awk -v name="$name" '$1 == name { print $2 }' "$work/remote")"
  [ "$remote_size" = "$local_size" ] ||
    fail "the copy in the bucket is ${remote_size:-missing} bytes, but $local_size were sent"
  awk '{ print $1 }' "$work/remote" | LC_ALL=C sort >"$work/there" || fail "could not check the copy"
  LC_ALL=C sort -u "$list" | LC_ALL=C comm -23 - "$work/there" >"$work/lost" || fail "could not check the copy"
  [ ! -s "$work/lost" ] ||
    fail "$(lines "$work/lost") files of this copy are no longer in the bucket. The next backup sends them again."
  echo "Uploaded $url ($local_size bytes, encrypted)"

  # The safety backup of a restore (restore.sh) removes nothing here. On a new
  # server it holds next to nothing, and the older copies are all there is.
  [ -n "${RESTORING:-}" ] || offsite_prune "$keep_days" "$2"
)

# offsite_stamp <object name> <suffix>: the date of a copy or list, or fails.
offsite_stamp() {
  local stamp="${1#"$OFFSITE_PREFIX"}"
  stamp="${stamp%"$2"}"
  [ "$1" = "$OFFSITE_PREFIX$stamp$2" ] && [[ "$stamp" =~ $OFFSITE_STAMP_RE ]] && printf '%s' "$stamp"
}

offsite_remove() {
  local -a urls=()
  local object
  for object in "$@"; do urls+=("gs://$bucket/$object"); done
  while [ "${#urls[@]}" -gt 0 ]; do
    gcs rm "${urls[@]:0:$OFFSITE_GROUP_FILES}" </dev/null || fail "could not remove old copies from the bucket"
    urls=("${urls[@]:$OFFSITE_GROUP_FILES}")
  done
}

# offsite_prune <days> <date of tonight's copy>: removes copies older than <days>,
# then the files no kept copy needs. Called after a successful upload, with its
# listing of the bucket. Tonight's copy always stays, also when the clock was set
# right meanwhile. Only our own file names are touched.
offsite_prune() {
  local cutoff object stamp
  local -a old=() old_lists=() lists=() unused=()
  local -A copies=() needed=()
  # A new server before its restore, or one that lost its uploads. Copies in the
  # old format may hold uploads: their names do not tell. Files that the app did
  # not make do not count as uploads.
  if [ ! -s "$work/$OFFSITE_PREFIX$2$OFFSITE_LIST_SUFFIX" ] &&
    grep -qE "^${OFFSITE_FILE_PREFIX}|^${OFFSITE_PREFIX}[0-9TZ-]+\.tar\.gpg " "$work/remote"; then
    echo "This server has no uploads, but the bucket may hold some: nothing is removed from the bucket."
    return 0
  fi
  cutoff="$(date -u -d "-$1 days" +%Y-%m-%dT%H%MZ)" || fail "could not tell which copies are old"
  while read -r object _; do
    if stamp="$(offsite_stamp "$object" "$OFFSITE_SUFFIX")"; then
      if [[ "$stamp" < "$cutoff" ]] && [ "$stamp" != "$2" ]; then
        old+=("$object")
      else
        copies["$stamp"]=1
      fi
    elif stamp="$(offsite_stamp "$object" "$OFFSITE_OLD_SUFFIX")"; then
      # Holds its uploads itself.
      if [[ "$stamp" < "$cutoff" ]]; then old+=("$object"); fi
    fi
  done <"$work/remote"
  # A list counts without its copy too: that may still be on its way.
  while read -r object _; do
    stamp="$(offsite_stamp "$object" "$OFFSITE_LIST_SUFFIX")" || continue
    if [[ "$stamp" < "$cutoff" ]] && [ "$stamp" != "$2" ]; then
      old_lists+=("$object")
    else
      lists+=("gs://$bucket/$object")
      unset "copies[$stamp]"
    fi
  done <"$work/remote"

  if [ "${#old[@]}" -gt 0 ]; then
    echo "Removing ${#old[@]} copies older than $1 days from the bucket"
    offsite_remove "${old[@]}"
  fi
  # After the copies: a copy must never be there without its list.
  [ "${#old_lists[@]}" -eq 0 ] || offsite_remove "${old_lists[@]}"

  # Every kept copy has to say what it needs, or no file is removed.
  if [ "${#copies[@]}" -gt 0 ] || [ "${#lists[@]}" -eq 0 ] || ! offsite_needed "${lists[@]}"; then
    echo "Kept all files in the bucket: could not tell which files the older copies need."
    return 0
  fi
  while read -r object; do needed["$object"]=1; done <"$work/needed"
  while read -r object _; do
    [[ "$object" == "$OFFSITE_FILE_PREFIX"*.gpg ]] || continue
    [ -n "${needed[$object]:-}" ] || unused+=("$object")
  done <"$work/remote"
  if [ "${#unused[@]}" -gt 0 ]; then
    echo "Removing ${#unused[@]} files no copy needs any more from the bucket"
    offsite_remove "${unused[@]}"
  fi
}

# offsite_needed <list urls>: downloads the lists and joins them in
# $work/needed. Fails unless every one of them arrived with its full size.
offsite_needed() {
  local url object size
  mkdir "$work/lists" || return 1
  gcs cp "$@" "$work/lists/" </dev/null || return 1
  for url in "$@"; do
    object="${url##*/}"
    size="$(awk -v name="$object" '$1 == name { print $2 }' "$work/remote")" || return 1
    [ -f "$work/lists/$object" ] && [ "$(stat -c %s "$work/lists/$object")" = "$size" ] || return 1
  done
  cat "$work"/lists/* >"$work/needed" || return 1
  [ "$(wc -c <"$work/needed")" -eq "$(cat "$work"/lists/* | wc -c)" ]
}

# Prints the dates of the copies in the bucket, oldest first.
offsite_list() (
  set -o pipefail
  offsite_ready
  listing="$(offsite_remote)" || fail "this VM may not read gs://$bucket"
  stamps="$(while read -r object _; do
    offsite_stamp "$object" "$OFFSITE_SUFFIX" || offsite_stamp "$object" "$OFFSITE_OLD_SUFFIX" || continue
    echo
  done <<<"$listing" | sort -u)"
  [ -n "$stamps" ] || fail "found no copies in gs://$bucket"
  echo "$stamps"
)

# Gets the uploads of an unpacked copy, in groups. One that is not there or
# damaged is named, and does not keep the others from coming back.
offsite_fetch_files() {
  local to="$1/uploads" object name total=0 bytes=0
  local -A remote=()
  local -a group=() names=() missing=()
  mkdir -p "$to"
  [ "$(lines "$1/uploads.list")" = "$(lines "$1/objects")" ] || fail "the list of files is incomplete"
  while read -r object bytes; do remote["$object"]="$bytes"; done <"$work/remote"
  bytes=0
  while IFS=$'\t' read -r object name <&4; do
    [ "$object" != - ] || continue
    total=$((total + 1))
    if [ -z "${remote[$object]:-}" ]; then
      missing+=("$name")
      continue
    fi
    group+=("$object")
    names+=("$name")
    bytes=$((bytes + remote[$object]))
    if [ "${#group[@]}" -ge "$OFFSITE_GROUP_FILES" ] || [ "$bytes" -ge "$OFFSITE_GROUP_BYTES" ]; then
      offsite_fetch_group
      bytes=0
    fi
  done 4<"$1/objects"
  [ "${#group[@]}" -eq 0 ] || offsite_fetch_group

  # Everything the copy lists has to be here, except what the bucket lost.
  list_files "$to" >"$work/fetched" || fail "could not read the files of this copy"
  LC_ALL=C comm -23 "$1/uploads.list" "$work/fetched" >"$work/gone" || fail "could not check the files"
  [ "$(cut -d ' ' -f 4- "$work/gone" | sort)" = "$(printf '%s\n' "${missing[@]}" | sort)" ] ||
    fail "the files in the bucket are not the ones this copy lists"
  if [ "${#missing[@]}" -gt 0 ]; then
    echo "Warning: ${#missing[@]} of the $total files of this copy are missing or damaged in the bucket."
    echo "They will not be there after the restore:"
    printf '  %s\n' "${missing[@]}"
  fi
  rm -f "$1/uploads.list" "$1/objects"
}

# Downloads and unpacks $group, and empties it.
offsite_fetch_group() {
  local i
  mkdir "$work/group" || fail "no room for a temporary folder"
  gcs cp "${group[@]/#/gs://$bucket/}" "$work/group/" </dev/null || fail "could not download the files of this copy"
  for i in "${!group[@]}"; do
    # Opened in full before it is unpacked, so no half file is put back.
    if offsite_gpg --decrypt --output "$work/opened.tar" "$work/group/${group[$i]}"; then
      tar -C "$to" --numeric-owner -xpf "$work/opened.tar" || fail "could not unpack an upload. Is the disk full?"
    elif offsite_gpg --decrypt "$work/group/${group[$i]}" >/dev/null 2>&1; then
      # The file is fine, so it was the disk that could not take it.
      fail "could not unpack an upload. Is the disk full? Nothing was replaced."
    else
      missing+=("${names[$i]}")
    fi
    rm -f "$work/opened.tar" "$work/group/${group[$i]}"
  done
  rm -rf "${work:?}/group"
  group=()
  names=()
}

# offsite_fetch <date> <folder>: downloads one copy and unpacks it into the
# folder, which then holds a backup like the ones backup.sh makes.
offsite_fetch() (
  set -o pipefail
  offsite_ready
  [ -n "$2" ] || fail "offsite_fetch needs a folder"
  [[ "$1" =~ $OFFSITE_STAMP_RE ]] || fail "\"$1\" is not a backup date like 2026-12-17T0330Z"
  trap offsite_finish EXIT
  offsite_workdir
  offsite_remote >"$work/remote" || fail "this VM may not read gs://$bucket"
  name="$OFFSITE_PREFIX$1$OFFSITE_SUFFIX"
  grep -q "^$name " "$work/remote" || name="$OFFSITE_PREFIX$1$OFFSITE_OLD_SUFFIX"
  gcs cp "gs://$bucket/$name" "$work/$name" || fail "could not download gs://$bucket/$name"
  mkdir -m 700 "$work/unpacked"
  # Uploads keep their owner and permissions, or the app could not read them.
  offsite_gpg --decrypt "$work/$name" | tar -C "$work/unpacked" --numeric-owner -xpf - ||
    fail "could not decrypt $name. Is BACKUP_GCS_PASSPHRASE the one used when it was made?"
  [ ! -f "$work/unpacked/uploads.list" ] || offsite_fetch_files "$work/unpacked"
  if [ ! -f "$work/unpacked/database.dump" ] ||
    { [ ! -d "$work/unpacked/uploads" ] && [ ! -f "$work/unpacked/uploads.tar.gz" ]; }; then
    fail "$name does not hold a LinkTrack backup"
  fi
  rm -rf "$2"
  mv "$work/unpacked" "$2"
)
