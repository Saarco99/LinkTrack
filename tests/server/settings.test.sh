#!/usr/bin/env bash
# Tests the settings check that update.sh and install.sh run before a restart
# (check_settings in scripts/server/common.sh) with the real docker-compose
# files, the real `docker compose config` and the real check. Only the container
# is left out: the check runs here, from dist. Starts nothing.
# Needs Docker and `pnpm worker:build`. Run: bash tests/server/settings.test.sh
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
    cat "$tmp/out" >&2 || true
    exit 1
  fi
}

bin="$tmp/bin"
repo="$tmp/repo"
mkdir -p "$bin" "$repo/scripts/server" "$repo/deploy"
cp "$root/docker-compose.yml" "$repo/"
cp "$root/deploy/docker-compose.server.yml" "$repo/deploy/"
cp "$root/scripts/server/common.sh" "$repo/scripts/server/"
printf '#!/usr/bin/env bash\nset -euo pipefail\nsource "%s"\ncheck_settings\n' \
  "$repo/scripts/server/common.sh" >"$tmp/run"

# Exact arguments on purpose: a lost flag or another file name must fail here,
# not on the server.
cat >"$bin/docker" <<SH
#!/usr/bin/env bash
case "\$*" in
  *" config --format json") exec "$(command -v docker)" "\$@" ;;
  *" run --rm --no-deps -T migrate node dist/check-settings.cjs") exec node "$root/dist/check-settings.cjs" ;;
  *) echo "unexpected call: docker \$*" >&2; exit 64 ;;
esac
SH
chmod +x "$bin/docker"
export PATH="$bin:$PATH"

# Every optional feature on. Made-up values.
everything="POSTGRES_PASSWORD=made-up
LINKTRACK_DOMAIN=promo.example.com
APP_URL=https://promo.example.com
AUTH_SECRET=0123456789abcdef0123456789abcdef
ENCRYPTION_KEY=AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=
ALLOW_SIGNUP=true
SUPPORT_EMAIL=support@example.com
SYSTEM_SMTP_HOST=smtp.example.com
SYSTEM_SMTP_USERNAME=accounts@example.com
SYSTEM_SMTP_PASSWORD='made\$up\$\$'
SYSTEM_MAIL_FROM=accounts@example.com
POOL_MODE=testers
POOL_TESTERS=wren@example.com,avery@example.com
ARTIST_PAGES=open
SENT_TO_YOU=open
PRIVATE_POOLS=open
GOOGLE_CLIENT_ID=made-up
GOOGLE_CLIENT_SECRET=made-up
GMAIL_CONNECT_ENABLED=true
SOUNDCLOUD_CLIENT_ID=made-up
SOUNDCLOUD_CLIENT_SECRET=made-up
PLANS_ENABLED=true
POLAR_ACCESS_TOKEN=made-up-token
LAUNCH_VIDEO_PATH=/app/data/uploads/site/launch.mp4"

settings() { # settings <text of .env>: the exit status goes to $status
  printf '%s\n' "$1" >"$repo/.env"
  status=0
  bash "$tmp/run" >"$tmp/out" 2>&1 || status=$?
}
without() { grep -v "^$1=" <<<"$everything"; }

settings "$everything"
check "a server with every feature on passes" [ "$status" -eq 0 ]

settings "$(without SYSTEM_SMTP_HOST)"
check "the pool without a mailer is refused" [ "$status" -ne 0 ]
check "it names the missing setting" grep -q 'SYSTEM_SMTP_HOST: is required when POOL_MODE' "$tmp/out"
check "it says that nothing was restarted" grep -q 'Nothing was restarted' "$tmp/out"

settings "$(without AUTH_SECRET)
AUTH_SECRET=short-marker"
check "a wrong secret is refused" [ "$status" -ne 0 ]
check "it names the secret" grep -q 'AUTH_SECRET: ' "$tmp/out"
printed() { grep -q "$1" "$tmp/out"; }
check "it does not print the secret" eval '! printed short-marker'

settings "$(without POSTGRES_PASSWORD)"
check "a stack that Docker cannot read is refused" [ "$status" -ne 0 ]

echo "ok: $passed checks"
