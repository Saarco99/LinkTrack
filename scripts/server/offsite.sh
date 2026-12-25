# shellcheck shell=bash
# Off-site copies of the backups, in a Google Cloud Storage bucket. Sourced by
# backup.sh and restore.sh after common.sh, and only used when
# BACKUP_GCS_BUCKET is set in .env. docs/DEPLOY.md, "Off-site backups".
#
# Each copy is one file, linktrack-backup-<date>.tar.gpg: the database, the
# uploads and the .env, encrypted with BACKUP_GCS_PASSPHRASE before it leaves
# the server. Without that passphrase nobody can read a copy, us included.
#
# The functions run in subshells, so fail() inside them ends only the function.

# The nightly run gets systemd's short PATH, and Google's Ubuntu images keep
# gcloud in /snap/bin. Those folders are only added when the PATH has neither
# tool, so a tool already on the PATH is the one used.
if ! command -v gcloud >/dev/null 2>&1 && ! command -v gsutil >/dev/null 2>&1; then
  PATH="$PATH:/snap/bin:/usr/lib/google-cloud-sdk/bin"
fi

OFFSITE_PREFIX="linktrack-backup-"
OFFSITE_SUFFIX=".tar.gpg"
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

# Size of one object in the bucket, from `ls -l` ("<bytes>  <date>  <url>").
offsite_remote_size() {
  gcs ls -l "$1" | awk -v url="$1" '$NF == url { print $1 }'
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

  # Straight from tar into gpg: no unencrypted copy is written on the way.
  tar -C "$1" --format=posix -cf - database.dump uploads env.backup |
    offsite_gpg --symmetric --cipher-algo AES256 --s2k-digest-algo SHA512 \
      --compress-algo none --output "$file" ||
    fail "could not encrypt the backup"

  gcs cp "$file" "$url" || fail "could not upload to gs://$bucket. Check that the VM may write to the bucket (docs/DEPLOY.md, Off-site backups)."
  local_size="$(wc -c <"$file" | tr -d ' ')"
  remote_size="$(offsite_remote_size "$url")"
  [ "$remote_size" = "$local_size" ] ||
    fail "the copy in the bucket is ${remote_size:-missing} bytes, but $local_size were sent"
  echo "Uploaded $url ($local_size bytes, encrypted)"

  offsite_prune "$keep_days"
)

# Removes copies older than <days>. Called after a successful upload, so the
# newest copy is never among them. Only our own file names are touched.
offsite_prune() {
  local cutoff listing url name stamp
  local -a old=()
  cutoff="$(date -u -d "-$1 days" +%Y-%m-%dT%H%MZ)"
  listing="$(gcs ls "gs://$bucket/$OFFSITE_PREFIX*")" || fail "could not list the bucket to remove old copies"
  while IFS= read -r url; do
    name="${url##*/}"
    stamp="${name#"$OFFSITE_PREFIX"}"
    stamp="${stamp%"$OFFSITE_SUFFIX"}"
    [ "$name" = "$OFFSITE_PREFIX$stamp$OFFSITE_SUFFIX" ] || continue
    [[ "$stamp" =~ $OFFSITE_STAMP_RE ]] || continue
    if [[ "$stamp" < "$cutoff" ]]; then old+=("$url"); fi
  done <<<"$listing"
  [ "${#old[@]}" -gt 0 ] || return 0
  echo "Removing ${#old[@]} copies older than $1 days from the bucket"
  gcs rm "${old[@]}" || fail "could not remove old copies from the bucket"
}

# Prints the dates of the copies in the bucket, oldest first.
offsite_list() (
  offsite_ready
  listing="$(gcs ls "gs://$bucket/$OFFSITE_PREFIX*")" ||
    fail "found no copies in gs://$bucket, or this VM may not read it"
  while IFS= read -r url; do
    name="${url##*/}"
    stamp="${name#"$OFFSITE_PREFIX"}"
    stamp="${stamp%"$OFFSITE_SUFFIX"}"
    if [[ "$stamp" =~ $OFFSITE_STAMP_RE ]]; then echo "$stamp"; fi
  done <<<"$listing" | sort
)

# offsite_fetch <date> <folder>: downloads one copy and unpacks it into the
# folder, which then holds a backup like the ones backup.sh makes.
offsite_fetch() (
  set -o pipefail
  offsite_ready
  [ -n "$2" ] || fail "offsite_fetch needs a folder"
  [[ "$1" =~ $OFFSITE_STAMP_RE ]] || fail "\"$1\" is not a backup date like 2026-12-17T0330Z"
  trap offsite_finish EXIT
  offsite_workdir
  name="$OFFSITE_PREFIX$1$OFFSITE_SUFFIX"
  gcs cp "gs://$bucket/$name" "$work/$name" || fail "could not download gs://$bucket/$name"
  mkdir -m 700 "$work/unpacked"
  # Uploads keep their owner and permissions, or the app could not read them.
  offsite_gpg --decrypt "$work/$name" | tar -C "$work/unpacked" --numeric-owner -xpf - ||
    fail "could not decrypt $name. Is BACKUP_GCS_PASSPHRASE the one used when it was made?"
  if [ ! -f "$work/unpacked/database.dump" ] ||
    { [ ! -d "$work/unpacked/uploads" ] && [ ! -f "$work/unpacked/uploads.tar.gz" ]; }; then
    fail "$name does not hold a LinkTrack backup"
  fi
  rm -rf "$2"
  mv "$work/unpacked" "$2"
)
