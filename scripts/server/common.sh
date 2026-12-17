# Shared by the server scripts. Sourced, not run.

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/linktrack}"
# docker-compose.yml names the project "linktrack", so its volumes are named:
UPLOADS_VOLUME="linktrack_uploads"

say() { printf '\n\033[1;33m==> %s\033[0m\n' "$*"; }
fail() {
  printf '\n\033[1;31mError: %s\033[0m\n' "$*" >&2
  exit 1
}

require_root() {
  [ "$(id -u)" -eq 0 ] || fail "run this with sudo, for example: sudo $0 $*"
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
