#!/usr/bin/env bash
# Tests scripts/quickstart.sh with fake docker, openssl and curl on the PATH,
# in a throwaway copy of the repository. Works with bash 3.2 (macOS) too.
# Run: bash tests/server/quickstart.test.sh
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$here/../.."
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
    echo "--- output ---" >&2
    cat "$tmp/out" >&2 || true
    exit 1
  fi
}

# --- Fakes --------------------------------------------------------------------
# docker: FAKE_DOCKER_INFO=fail means the daemon is not running,
# FAKE_COMPOSE=missing means no compose plugin, FAKE_UP=fail makes the start fail.
fakes="$tmp/fakes"
mkdir -p "$fakes"
cat >"$fakes/docker" <<'SH'
#!/usr/bin/env bash
echo "docker $*" >>"$FAKE_CALLS"
case "$1 ${2:-}" in
  "compose version") [ "${FAKE_COMPOSE:-}" != missing ] || exit 1; echo "Docker Compose version v2.40.0" ;;
  "info "*) [ "${FAKE_DOCKER_INFO:-}" != fail ] || { echo "Cannot connect to the Docker daemon" >&2; exit 1; } ;;
  "compose up") [ "${FAKE_UP:-}" != fail ] || { echo "Bind for 0.0.0.0:3000 failed: port is already allocated" >&2; exit 1; } ;;
esac
exit 0
SH
# openssl: logs the call, then makes real random bytes like the real one.
cat >"$fakes/openssl" <<'SH'
#!/usr/bin/env bash
echo "openssl $*" >>"$FAKE_CALLS"
[ "$1" = rand ] || exit 1
case "$2" in
  -base64) head -c "$3" /dev/urandom | base64 ;;
  -hex) od -An -tx1 -N "$3" /dev/urandom | tr -d ' \n'; echo ;;
  *) exit 1 ;;
esac
SH
# curl: FAKE_HEALTH=down means the web app never answers.
cat >"$fakes/curl" <<'SH'
#!/usr/bin/env bash
echo "curl $*" >>"$FAKE_CALLS"
[ "${FAKE_HEALTH:-}" != down ] || exit 7
SH
chmod +x "$fakes"/*

# Only the system tools the script needs, so the real docker, openssl and curl
# on this machine never take part.
sys="$tmp/sys"
mkdir -p "$sys"
for tool in awk base64 bash cat chmod dirname grep head od rm sleep tail tr; do
  ln -s "$(command -v "$tool")" "$sys/$tool"
done

# A fresh copy of the repository with just what the script reads.
new_repo() {
  repo="$tmp/repo-$1"
  mkdir -p "$repo/scripts"
  cp "$root/scripts/quickstart.sh" "$repo/scripts/"
  cp "$root/.env.example" "$repo/"
}

# Runs the script in $repo with the given fakes (docker, openssl, curl) on the
# PATH. Sets $status; output goes to $tmp/out, fake calls to $tmp/calls.
run() {
  local bin="$tmp/bin" tool
  rm -rf "$bin"
  mkdir -p "$bin"
  for tool in "$@"; do
    ln -s "$fakes/$tool" "$bin/$tool"
  done
  : >"$tmp/calls"
  status=0
  env -i HOME="$tmp" PATH="$bin:$sys" FAKE_CALLS="$tmp/calls" \
    FAKE_DOCKER_INFO="${FAKE_DOCKER_INFO:-}" FAKE_COMPOSE="${FAKE_COMPOSE:-}" \
    FAKE_UP="${FAKE_UP:-}" FAKE_HEALTH="${FAKE_HEALTH:-}" \
    LINKTRACK_QUICKSTART_TIMEOUT="${LINKTRACK_QUICKSTART_TIMEOUT:-300}" \
    "$BASH" "$repo/scripts/quickstart.sh" >"$tmp/out" 2>&1 || status=$?
}

value() { grep -E "^$1=" "$repo/.env" | tail -n 1 | cut -d= -f2-; }
says() { grep -qF -- "$1" "$tmp/out"; }
called() { grep -qF -- "$1" "$tmp/calls"; }
not_called() { ! called "$1"; }
failed() { [ "$status" -ne 0 ]; }
succeeded() { [ "$status" -eq 0 ]; }
no_env() { [ ! -e "$repo/.env" ]; }
is_equal() { [ "$1" = "$2" ]; }
differ() { [ "$1" != "$2" ]; }
matches() { printf '%s' "$1" | grep -Eq "$2"; }
decodes_to() { [ "$(printf '%s' "$1" | base64 -d | wc -c | tr -d ' ')" = "$2" ]; }
private_file() { matches "$(ls -l "$1")" '^-rw-------'; }
not_printed() { ! grep -qF -- "$1" "$tmp/out" && ! grep -qF -- "$1" "$tmp/calls"; }

# Checks one .env made by the script, and that none of its secrets was printed.
check_new_env() {
  local auth key db
  auth="$(value AUTH_SECRET)"
  key="$(value ENCRYPTION_KEY)"
  db="$(value POSTGRES_PASSWORD)"
  check "$1: AUTH_SECRET is 64 base64 characters" matches "$auth" '^[A-Za-z0-9+/]{64}$'
  check "$1: ENCRYPTION_KEY decodes to 32 bytes" decodes_to "$key" 32
  check "$1: ENCRYPTION_KEY is base64" matches "$key" '^[A-Za-z0-9+/]+={0,2}$'
  check "$1: POSTGRES_PASSWORD is 48 hex characters" matches "$db" '^[0-9a-f]{48}$'
  check "$1: APP_URL is localhost" is_equal "$(value APP_URL)" "http://localhost:3000"
  check "$1: the other settings are kept" grep -q '^LOG_LEVEL=info$' "$repo/.env"
  check "$1: .env is readable only by its owner" private_file "$repo/.env"
  check "$1: AUTH_SECRET not printed" not_printed "$auth"
  check "$1: ENCRYPTION_KEY not printed" not_printed "$key"
  check "$1: POSTGRES_PASSWORD not printed" not_printed "$db"
  check "$1: no temporary file left" test ! -e "$repo/.env.quickstart.tmp"
}

# --- Without Docker -----------------------------------------------------------
new_repo no-docker
run openssl curl
check "no docker: fails" failed
check "no docker: says it is not installed" says "Docker is not installed"
check "no docker: links Docker Desktop" says "https://www.docker.com/products/docker-desktop/"
check "no docker: makes no .env" no_env

new_repo no-compose
FAKE_COMPOSE=missing run docker openssl curl
check "no compose: fails" failed
check "no compose: says Compose is missing" says "Docker Compose is missing"
check "no compose: makes no .env" no_env

new_repo not-running
FAKE_DOCKER_INFO=fail run docker openssl curl
check "docker stopped: fails" failed
check "docker stopped: says it is not running" says "not running"
check "docker stopped: does not start anything" not_called "compose up"
check "docker stopped: makes no .env" no_env

# --- A first run makes .env -----------------------------------------------------
new_repo first
run docker openssl curl
check "first run: succeeds" succeeded
check "first run: uses openssl" called "openssl rand"
check "first run: builds and starts the stack" called "docker compose up -d --build"
check "first run: waits on the health route" called "http://localhost:3000/api/health"
check "first run: prints the address" says "Open http://localhost:3000"
check "first run: reminds to keep .env" says "ENCRYPTION_KEY"
check_new_env "first run"
first_auth="$(value AUTH_SECRET)"
first_key="$(value ENCRYPTION_KEY)"
first_db="$(value POSTGRES_PASSWORD)"

new_repo second
run docker openssl curl
check "second run: succeeds" succeeded
check_new_env "second run"
check "each run: new AUTH_SECRET" differ "$first_auth" "$(value AUTH_SECRET)"
check "each run: new ENCRYPTION_KEY" differ "$first_key" "$(value ENCRYPTION_KEY)"
check "each run: new POSTGRES_PASSWORD" differ "$first_db" "$(value POSTGRES_PASSWORD)"

new_repo no-openssl
run docker curl
check "without openssl: succeeds" succeeded
check "without openssl: does not call it" not_called "openssl"
check_new_env "without openssl"

# --- An existing .env is used as it is -----------------------------------------
new_repo existing
cat >"$repo/.env" <<'ENV'
APP_URL=http://localhost:3005
AUTH_SECRET=existing-auth-secret-0123456789-abcdefghijklmnop
ENCRYPTION_KEY=AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=
POSTGRES_PASSWORD=existingdbpassword0123456789
WEB_PORT=3005
ENV
cp "$repo/.env" "$tmp/env-before"
run docker openssl curl
check "existing .env: succeeds" succeeded
check "existing .env: is not changed" cmp -s "$tmp/env-before" "$repo/.env"
check "existing .env: no new secrets made" not_called "openssl"
check "existing .env: starts the stack" called "docker compose up -d --build"
check "existing .env: waits on its port" called "http://localhost:3005/api/health"
check "existing .env: prints its address" says "Open http://localhost:3005"
check "existing .env: AUTH_SECRET not printed" not_printed "existing-auth-secret"
check "existing .env: ENCRYPTION_KEY not printed" not_printed "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8="
check "existing .env: POSTGRES_PASSWORD not printed" not_printed "existingdbpassword"

new_repo incomplete
printf 'APP_URL=http://localhost:3000\nAUTH_SECRET=\nENCRYPTION_KEY=\nPOSTGRES_PASSWORD=secretdbpassword\n' >"$repo/.env"
cp "$repo/.env" "$tmp/env-before"
run docker openssl curl
check "incomplete .env: fails" failed
check "incomplete .env: names what is missing" says "AUTH_SECRET ENCRYPTION_KEY"
check "incomplete .env: is not changed" cmp -s "$tmp/env-before" "$repo/.env"
check "incomplete .env: does not start anything" not_called "compose up"
check "incomplete .env: password not printed" not_printed "secretdbpassword"

# --- When starting goes wrong ---------------------------------------------------
new_repo up-fails
FAKE_UP=fail run docker openssl curl
check "start fails: fails" failed
check "start fails: suggests another port" says "WEB_PORT=3001"
check "start fails: keeps the new .env" test -s "$repo/.env"

new_repo no-answer
FAKE_HEALTH=down LINKTRACK_QUICKSTART_TIMEOUT=1 run docker openssl curl
check "no answer: fails" failed
check "no answer: says it did not answer" says "did not answer"
check "no answer: points to the logs" says "docker compose logs --tail 100 web worker"

echo "quickstart: $passed checks passed"
