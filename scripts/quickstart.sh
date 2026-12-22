#!/usr/bin/env bash
# Starts LinkTrack on this computer (macOS or Linux) with Docker in one go:
# checks Docker, makes .env with new random secrets the first time, builds
# and starts the stack, and waits until the web app answers.
# Run from anywhere: ./scripts/quickstart.sh
#
# macOS ships bash 3.2, so this script avoids anything newer.
set -euo pipefail

cd "$(dirname "$0")/.."

DOCKER_URL="https://www.docker.com/products/docker-desktop/"
TIMEOUT="${LINKTRACK_QUICKSTART_TIMEOUT:-300}"

say() { printf '%s\n' "$@"; }
fail() {
  printf '\n%s\n' "$@" >&2
  exit 1
}

# --- Docker ------------------------------------------------------------------

if ! command -v docker >/dev/null 2>&1; then
  fail "LinkTrack runs in Docker, and Docker is not installed on this computer." \
    "Install Docker Desktop (free for personal use) from:" \
    "  $DOCKER_URL" \
    "Open it once, wait until it says it is running, then run this again."
fi
if ! docker compose version >/dev/null 2>&1; then
  fail "Docker is installed, but Docker Compose is missing." \
    "Docker Desktop includes it: install or update it from:" \
    "  $DOCKER_URL" \
    "On Linux without Docker Desktop, install the docker-compose-plugin package."
fi
if ! docker info >/dev/null 2>&1; then
  fail "Docker is installed but not running." \
    "Open Docker Desktop and wait until it says it is running, then run this again." \
    "(On Linux: sudo systemctl start docker, and make sure your user may use Docker.)"
fi

# --- Settings (.env) ---------------------------------------------------------

# The value of one setting in .env, without quotes; empty when it is not set.
setting() {
  local line
  line="$(grep -E "^$1=" .env 2>/dev/null | tail -n 1 || true)"
  line="${line#*=}"
  line="${line%\"}"
  line="${line#\"}"
  printf '%s' "$line"
}

# Random bytes, from openssl when it is there and from /dev/urandom otherwise.
random_base64() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -base64 "$1" | tr -d '\n'
  else
    head -c "$1" /dev/urandom | base64 | tr -d '\n'
  fi
}
random_hex() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex "$1" | tr -d '\n'
  else
    od -An -tx1 -N "$1" /dev/urandom | tr -d ' \n'
  fi
}

port="${WEB_PORT:-}"
if [ -z "$port" ] && [ -f .env ]; then
  port="$(setting WEB_PORT)"
fi
port="${port:-3000}"
# WEB_PORT may be "127.0.0.1:3000"; the port is the part after the last colon.
port="${port##*:}"

if [ -f .env ]; then
  say "Using your existing settings file (.env)."
else
  [ -f .env.example ] || fail "Could not find .env.example. Run this from inside the LinkTrack folder."
  say "Making a settings file (.env) with new random secrets..."
  # Read through ENVIRON, not awk -v, so no character in a secret is changed.
  AUTH_SECRET="$(random_base64 48)" \
    ENCRYPTION_KEY="$(random_base64 32)" \
    POSTGRES_PASSWORD="$(random_hex 24)" \
    APP_URL="http://localhost:$port" \
    awk '
      /^AUTH_SECRET=/ { print "AUTH_SECRET=" ENVIRON["AUTH_SECRET"]; next }
      /^ENCRYPTION_KEY=/ { print "ENCRYPTION_KEY=" ENVIRON["ENCRYPTION_KEY"]; next }
      /^POSTGRES_PASSWORD=/ { print "POSTGRES_PASSWORD=" ENVIRON["POSTGRES_PASSWORD"]; next }
      /^APP_URL=/ { print "APP_URL=" ENVIRON["APP_URL"]; next }
      { print }
    ' .env.example >.env.quickstart.tmp
  chmod 600 .env.quickstart.tmp
  # noclobber: never replace a .env that appeared in the meantime.
  if ! (set -o noclobber && cat .env.quickstart.tmp >.env) 2>/dev/null; then
    rm -f .env.quickstart.tmp
    fail "A .env file appeared while this ran. It was left as it is: run this again."
  fi
  rm -f .env.quickstart.tmp
  chmod 600 .env
fi

missing=""
for name in APP_URL AUTH_SECRET ENCRYPTION_KEY POSTGRES_PASSWORD; do
  if [ -z "$(setting "$name")" ]; then
    missing="$missing $name"
  fi
done
if [ -n "$missing" ]; then
  fail "Your .env has no value for:$missing" \
    "Fill them in (see .env.example for how to make each one), then run this again." \
    "If LinkTrack has never run on this computer, you can also delete .env and" \
    "run this again to get a new one with fresh secrets."
fi

app_url="$(setting APP_URL)"

# --- Start -------------------------------------------------------------------

say "Starting LinkTrack. The first time takes 5 to 15 minutes while it builds..."
if ! docker compose up -d --build; then
  fail "LinkTrack could not start. The lines above say why. Common causes:" \
    "- Port $port is taken by another app: add WEB_PORT=3001 to .env, set" \
    "  APP_URL=http://localhost:3001, and run this again." \
    "- The build was \"killed\" or ran \"out of memory\": give Docker 4 GB or more" \
    "  under Docker Desktop, Settings, Resources, and run this again."
fi

health="http://localhost:$port/api/health"
answers() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsS -o /dev/null --max-time 5 "$health" >/dev/null 2>&1
  else
    docker compose exec -T web node -e \
      "fetch('http://127.0.0.1:3000/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))" \
      >/dev/null 2>&1
  fi
}

say "Waiting for LinkTrack to answer..."
SECONDS=0
until answers; do
  if [ "$SECONDS" -ge "$TIMEOUT" ]; then
    fail "LinkTrack did not answer at $health within $TIMEOUT seconds." \
      "See what went wrong with:" \
      "  docker compose logs --tail 100 web worker" \
      "Once it is fixed, run this again."
  fi
  sleep 3
done

say "" \
  "LinkTrack is running. Open $app_url and create your account." \
  "" \
  "Keep a copy of the .env file in this folder somewhere safe, such as a password" \
  "manager or an external drive. Its ENCRYPTION_KEY is the only way to read your" \
  "saved mailbox passwords after a move or a restore." \
  "" \
  "Stop it:        docker compose stop" \
  "Start it again: ./scripts/quickstart.sh (or docker compose up -d)"
