# shellcheck shell=bash
# Shared by the server scripts. Sourced, not run.

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/linktrack}"
# Where backup.sh notes when the last backup finished and whether a copy left
# this server, for the admin health screen.
STATUS_DIR="${STATUS_DIR:-/var/lib/linktrack}"
# docker-compose.yml names the project "linktrack", so its volumes are named:
# shellcheck disable=SC2034 # used by the scripts that source this file
UPLOADS_VOLUME="linktrack_uploads"

# The folder on this server that holds the uploads volume.
uploads_dir() {
  local dir
  dir="$(docker volume inspect --format '{{ .Mountpoint }}' "$UPLOADS_VOLUME" 2>/dev/null)" || true
  if [ -z "$dir" ] || [ ! -d "$dir" ]; then
    fail "cannot find the uploads (Docker volume $UPLOADS_VOLUME)"
  fi
  printf '%s' "$dir"
}

# One line for each upload in a folder: size, time, owner with permissions, and
# name. Leaves out what
# backups do not hold (backup.sh, save_uploads).
list_files() {
  (cd "$1" && find . -ignore_readdir_race -name .marked -prune -o \
    -type f ! -name '*.encoding' ! -name '*.part' -printf '%s %T@ %U.%G.%m %P\n' | LC_ALL=C sort)
}

say() { printf '\n\033[1;33m==> %s\033[0m\n' "$*"; }
fail() {
  printf '\n\033[1;31mError: %s\033[0m\n' "$*" >&2
  exit 1
}

require_root() {
  [ "$(id -u)" -eq 0 ] || fail "run this with sudo, for example: sudo $0"
}

# one_at_a_time "$@": runs the script again once no other backup or restore is
# running, and ends with it. Two at once could remove what the other needs.
# The lock lies with the backups, which only root can open: the web app can read
# STATUS_DIR, and could hold a lock there. -o keeps the lock from programs that
# a stopped script leaves behind.
one_at_a_time() {
  [ -z "${LINKTRACK_BACKUP_LOCK:-}" ] || return 0
  local lock="$BACKUP_DIR/.lock" status=0
  (umask 077 && mkdir -p "$BACKUP_DIR" && : >>"$lock")
  flock -n -o "$lock" true || echo "Waiting for another backup or restore to finish"
  LINKTRACK_BACKUP_LOCK=held flock -o -w "${LOCK_WAIT_SECONDS:-10800}" -E 75 "$lock" \
    "$BASH" "$0" "$@" || status=$?
  [ "$status" -ne 75 ] || fail "another backup or restore is still running. Nothing was done."
  exit "$status"
}

# Every docker compose call goes through here, so the server override and
# the .env next to docker-compose.yml are always used.
compose() {
  docker compose \
    --project-directory "$REPO_DIR" \
    -f "$REPO_DIR/docker-compose.yml" \
    -f "$REPO_DIR/deploy/docker-compose.server.yml" \
    "$@"
}

# Stops when LinkTrack would refuse the settings in .env. Run it after the build
# and before a restart: a restart takes the running site down first, and only
# then finds out. Names the setting, never its value.
check_settings() {
  say "Checking the settings"
  compose config --format json |
    compose run --rm --no-deps -T migrate node dist/check-settings.cjs ||
    fail "LinkTrack would not start with these settings. Nothing was restarted: the site still runs as before. Correct $REPO_DIR/.env and run this again."
}

# Reads one value from .env without running it as shell code.
env_value() {
  local key="$1"
  [ -f "$REPO_DIR/.env" ] || return 0
  # awk, not grep: a missing key must give "" and not fail under pipefail.
  awk -v key="$key" 'index($0, key "=") == 1 { value = substr($0, length(key) + 2) } END { print value }' \
    "$REPO_DIR/.env" | sed -e 's/^"//' -e 's/"$//'
}

# Whether an IPv4 address can be reached from the internet: not private
# (10/8, 172.16/12, 192.168/16), shared (100.64/10), loopback, link-local,
# multicast or reserved.
is_public_ipv4() {
  [[ "${1:-}" =~ ^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$ ]] || return 1
  local a=$((10#${BASH_REMATCH[1]})) b=$((10#${BASH_REMATCH[2]}))
  local c=$((10#${BASH_REMATCH[3]})) d=$((10#${BASH_REMATCH[4]}))
  [ "$a" -le 255 ] && [ "$b" -le 255 ] && [ "$c" -le 255 ] && [ "$d" -le 255 ] || return 1
  [ "$a" -eq 0 ] || [ "$a" -eq 10 ] || [ "$a" -eq 127 ] || [ "$a" -ge 224 ] && return 1
  [ "$a" -eq 100 ] && [ "$b" -ge 64 ] && [ "$b" -le 127 ] && return 1
  [ "$a" -eq 169 ] && [ "$b" -eq 254 ] && return 1
  [ "$a" -eq 172 ] && [ "$b" -ge 16 ] && [ "$b" -le 31 ] && return 1
  [ "$a" -eq 192 ] && [ "$b" -eq 168 ] && return 1
  return 0
}

# Prints this server's public IPv4 address, or nothing when the server cannot
# tell. No outside service is asked: where the provider puts the public
# address behind a private one (Google Cloud, AWS, Azure), only Google Cloud's
# metadata server can name it, and the caller asks the person instead.
public_ip() {
  local ip
  # Most providers (Hetzner, DigitalOcean, Linode, Vultr) give the server its
  # public address directly. "ip route get" only looks up the route; it sends
  # nothing.
  ip="$(ip -4 route get 1.1.1.1 2>/dev/null |
    awk '{ for (i = 1; i < NF; i++) if ($i == "src") { print $(i + 1); exit } }' || true)"
  if is_public_ipv4 "$ip"; then
    echo "$ip"
    return 0
  fi
  for ip in $(hostname -I 2>/dev/null || true); do
    if is_public_ipv4 "$ip"; then
      echo "$ip"
      return 0
    fi
  done
  # Google Cloud's metadata server knows the VM's public address; nothing
  # leaves Google's network for this. Elsewhere the name does not resolve.
  ip="$(curl -fs -m 3 -H "Metadata-Flavor: Google" \
    "http://metadata.google.internal/computeMetadata/v1/instance/network-interfaces/0/access-configs/0/external-ip" \
    2>/dev/null || true)"
  if is_public_ipv4 "$ip"; then
    echo "$ip"
  fi
  return 0
}

# The folder name of each backup, its UTC date and time: 2026-12-17T0330Z.
# shellcheck disable=SC2034 # used by the scripts that source this file
BACKUP_STAMP_RE='^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{4}Z$'

# Most disk the Docker build cache may keep. One full build (dependencies,
# pnpm's download store, the audiowmark build and the app) is about 3 GB, so
# the next update still finds the newest build's cache.
BUILD_CACHE_MAX="3gb"

# backup.sh exits with this when the backup is saved on this server but its
# copy to Google Cloud failed.
BACKUP_OFFSITE_FAILED=3

# Runs backup.sh before an update or a restore. A backup that is saved here
# but not copied off-site does not stop them.
backup_now() {
  local status=0
  "$REPO_DIR/scripts/server/backup.sh" || status=$?
  if [ "$status" -eq "$BACKUP_OFFSITE_FAILED" ]; then
    echo "Going on: the backup is saved on this server."
    return 0
  fi
  return "$status"
}

# Frees what the server piles up: build leftovers from updates, old system
# logs and old rotated log files. The running app, its data and the backups
# are never touched here. Run by backup.sh every night and by update.sh.
clean_up_disk() {
  say "Freeing disk space"
  # By size, not age: the least recently used records go first. A limit by
  # age (until=24h) kept every build of a busy day, 7 GB on one server, and a
  # record stays while a newer one is built on it, however old it is.
  # --max-used-space is the flag of the buildx plugin that install.sh
  # installs; Docker without buildx knows only --keep-storage.
  docker builder prune -af --max-used-space "$BUILD_CACHE_MAX" >/dev/null 2>&1 ||
    docker builder prune -af --keep-storage "$BUILD_CACHE_MAX" >/dev/null || true
  docker image prune -f >/dev/null || true
  journalctl --vacuum-size=200M >/dev/null 2>&1 || true
  find /var/log -type f \( -name '*.gz' -o -name '*.[0-9]' -o -name '*.old' \) -mtime +7 -delete 2>/dev/null || true
  df -h / | tail -1
}
