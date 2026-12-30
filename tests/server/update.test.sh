#!/usr/bin/env bash
# Tests that update.sh checks the settings before it restarts anything: with a
# setting that LinkTrack would refuse, the running site stays as it is. Fake
# docker, git and system programs on the PATH; the backup is a stand-in.
# Run: bash tests/server/update.test.sh
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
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
    echo "--- calls:" >&2
    cat "$tmp/calls" >&2 || true
    echo "--- output of the last run:" >&2
    cat "$tmp/out" >&2 || true
    exit 1
  fi
}

bin="$tmp/bin"
repo="$tmp/repo"
mkdir -p "$bin" "$repo/scripts/server"
cp "$here"/../../scripts/server/{common,update}.sh "$repo/scripts/server/"

# --- Fakes --------------------------------------------------------------------
fake() { # fake <name> <line of shell>
  printf '#!/usr/bin/env bash\n%s\n' "$2" >"$bin/$1"
}
fake id 'echo 0'
fake stat 'echo artist'
fake sudo 'shift 2; exec "$@"'
# clean_up_disk clears old system logs: never the ones of the computer that
# runs this test.
fake find 'exit 0'
fake journalctl 'exit 0'
fake df 'echo "/dev/fake 30G 10G 20G 33% /"'
cat >"$bin/git" <<'SH'
#!/usr/bin/env bash
case "$*" in *rev-parse*) echo abc1234 ;; *) echo "git ${*: -2}" >>"$FAKE_CALLS" ;; esac
SH
cat >"$bin/docker" <<'SH'
#!/usr/bin/env bash
shift_to_command() { while [ $# -gt 0 ]; do case "$1" in build | config | run | up | ps | prune) break ;; esac; shift; done; echo "$*"; }
call="$(shift_to_command "$@")"
echo "$call" >>"$FAKE_CALLS"
case "$call" in
  build*) [ "${FAKE_FAIL:-}" != build ] ;;
  config*) [ "${FAKE_FAIL:-}" != config ] && echo '{"services":{}}' ;;
  run*check-settings*)
    cat >"$FAKE_STDIN"
    [ "${FAKE_FAIL:-}" != settings ] || { echo "SUPPORT_EMAIL: must be an email address (web)" >&2; exit 1; } ;;
esac
SH
cat >"$repo/scripts/server/backup.sh" <<'SH'
#!/usr/bin/env bash
echo backup >>"$FAKE_CALLS"
SH
chmod +x "$bin"/* "$repo/scripts/server"/*.sh
export PATH="$bin:$PATH" FAKE_CALLS="$tmp/calls" FAKE_STDIN="$tmp/stdin"

# A pull that brings another update.sh: what follows it must be the new one.
cat >"$tmp/newer-update.sh" <<'SH'
#!/usr/bin/env bash
echo "the newer script $*" >>"$FAKE_CALLS"
SH

update() { # update [what fails]: the exit status goes to $status
  : >"$tmp/calls"
  : >"$tmp/stdin"
  status=0
  FAKE_FAIL="${1:-}" bash "$repo/scripts/server/update.sh" >"$tmp/out" 2>&1 || status=$?
}
line_of() { grep -n -m1 -- "$1" "$tmp/calls" | cut -d: -f1; }
restarted() { grep -q '^up ' "$tmp/calls"; }
before() { [ -n "$(line_of "$1")" ] && [ -n "$(line_of "$2")" ] && [ "$(line_of "$1")" -lt "$(line_of "$2")" ]; }

# --- Correct settings ---------------------------------------------------------
update
check "an update with correct settings succeeds" [ "$status" -eq 0 ]
check "it backs up before it gets the new code" before '^backup$' '^git pull'
check "it builds before it checks the settings" before '^build' 'check-settings'
check "it checks the settings before it restarts" before 'check-settings' '^up '
check "the check gets the settings of the whole stack" grep -q '"services"' "$tmp/stdin"
check "the check starts nothing else" grep -q '^run .*--no-deps.*check-settings' "$tmp/calls"
check "it says it is done" grep -q 'Updated' "$tmp/out"

# --- A setting that LinkTrack would refuse ------------------------------------
update settings
check "an update with a wrong setting fails" [ "$status" -ne 0 ]
check "nothing is restarted" eval '! restarted'
check "it names the setting" grep -q 'SUPPORT_EMAIL: must be an email address' "$tmp/out"
check "it says that nothing was restarted" grep -q 'Nothing was restarted' "$tmp/out"

for failure in config build; do
  update "$failure"
  check "a failed $failure stops the update" [ "$status" -ne 0 ]
  check "nothing is restarted after a failed $failure" eval '! restarted'
done

# --- A new version of update.sh itself ----------------------------------------
cat >"$bin/git" <<'SH'
#!/usr/bin/env bash
# As git does: a new file in place of the old one.
case "$*" in *pull*) mv "$NEWER" "$TARGET" ;; esac
SH
export NEWER="$tmp/newer-update.sh" TARGET="$repo/scripts/server/update.sh"
update
check "after the pull, the new script takes over" grep -q '^the newer script --pulled$' "$tmp/calls"
went_on() { grep -qE '^(build|run|up)' "$tmp/calls"; }
check "the old one does nothing more" eval '! went_on'

echo "ok: $passed checks"
