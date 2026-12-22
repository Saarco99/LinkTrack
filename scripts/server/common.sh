# shellcheck shell=bash
# Shared by the server scripts. Sourced, not run.

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/linktrack}"
# Where backup.sh notes when the last backup finished, for the admin health screen.
STATUS_DIR="${STATUS_DIR:-/var/lib/linktrack}"
# docker-compose.yml names the project "linktrack", so its volumes are named:
# shellcheck disable=SC2034 # used by the scripts that source this file
UPLOADS_VOLUME="linktrack_uploads"

say() { printf '\n\033[1;33m==> %s\033[0m\n' "$*"; }
fail() {
  printf '\n\033[1;31mError: %s\033[0m\n' "$*" >&2
  exit 1
}

require_root() {
  [ "$(id -u)" -eq 0 ] || fail "run this with sudo, for example: sudo $0"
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

# Reads one value from .env without running it as shell code.
env_value() {
  local key="$1"
  [ -f "$REPO_DIR/.env" ] || return 0
  # awk, not grep: a missing key must give "" and not fail under pipefail.
  awk -v key="$key" 'index($0, key "=") == 1 { value = substr($0, length(key) + 2) } END { print value }' \
    "$REPO_DIR/.env" | sed -e 's/^"//' -e 's/"$//'
}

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
  # Leftovers of builds older than a day; the newest build keeps its cache.
  docker builder prune -af --filter until=24h >/dev/null || true
  docker image prune -f >/dev/null || true
  journalctl --vacuum-size=200M >/dev/null 2>&1 || true
  find /var/log -type f \( -name '*.gz' -o -name '*.[0-9]' -o -name '*.old' \) -mtime +7 -delete 2>/dev/null || true
  df -h / | tail -1
}
