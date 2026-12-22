#!/usr/bin/env bash
# Tests how the server scripts find the server's public IP
# (public_ip in scripts/server/common.sh), with fake ip, hostname and curl on
# the PATH standing in for different providers. Needs bash 4+.
# Run: bash tests/server/public-ip.test.sh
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
    exit 1
  fi
}

bin="$tmp/bin"
mkdir -p "$bin"

# --- Fakes --------------------------------------------------------------------
# Each fake prints what the test puts in its FAKE_ variable; an empty
# variable means the command fails, as on a server without that address.
cat >"$bin/ip" <<'SH'
#!/usr/bin/env bash
echo "ip $*" >>"$FAKE_CALLS"
[ -n "${FAKE_ROUTE_SRC:-}" ] || exit 2
echo "1.1.1.1 via 192.0.2.1 dev eth0 src $FAKE_ROUTE_SRC uid 0"
echo "    cache"
SH
cat >"$bin/hostname" <<'SH'
#!/usr/bin/env bash
echo "hostname $*" >>"$FAKE_CALLS"
[ -n "${FAKE_HOSTNAME_I:-}" ] || exit 1
echo "$FAKE_HOSTNAME_I "
SH
cat >"$bin/curl" <<'SH'
#!/usr/bin/env bash
echo "curl $*" >>"$FAKE_CALLS"
[ -n "${FAKE_METADATA:-}" ] || { echo "curl: (6) Could not resolve host" >&2; exit 6; }
printf '%s' "$FAKE_METADATA"
SH
chmod +x "$bin"/*
export PATH="$bin:$PATH" FAKE_CALLS="$tmp/calls"

# shellcheck source=scripts/server/common.sh
source "$here/../../scripts/server/common.sh"

# Sets the fakes for one provider, then runs public_ip.
run() {
  FAKE_ROUTE_SRC="$1" FAKE_HOSTNAME_I="$2" FAKE_METADATA="$3"
  export FAKE_ROUTE_SRC FAKE_HOSTNAME_I FAKE_METADATA
  : >"$FAKE_CALLS"
  found="$(public_ip)"
  cat "$FAKE_CALLS" >>"$tmp/all-calls"
}
found_is() { [ "$found" = "$1" ]; }
not_public() { ! is_public_ipv4 "$1"; }
asked_metadata() { grep -q '^curl .*metadata.google.internal' "$FAKE_CALLS"; }
no_metadata() { ! asked_metadata; }
no_outside_call() {
  # The only network call allowed is Google Cloud's metadata server.
  ! grep '^curl ' "$tmp/all-calls" | grep -qv 'http://metadata.google.internal/'
}

# --- Which addresses count as public -----------------------------------------
for address in 8.8.8.8 203.0.113.7 34.120.5.9 172.32.0.1 100.128.0.1 192.169.1.1; do
  check "$address is public" is_public_ipv4 "$address"
done
for address in 10.1.2.3 172.16.0.1 172.31.255.255 192.168.1.10 100.64.0.1 \
  127.0.0.1 169.254.169.254 0.0.0.0 224.0.0.1 255.255.255.255 256.1.1.1 \
  1.2.3 1.2.3.4.5 abc "" " 8.8.8.8" "<html>"; do
  check "\"$address\" is not public" not_public "$address"
done

# --- Hetzner, DigitalOcean: the public address is on the server ---------------
run 203.0.113.7 "203.0.113.7 2001:db8::1" ""
check "a server with its own public address finds it" found_is 203.0.113.7
check "a server with its own public address asks no metadata server" no_metadata

# --- Docker's bridge address comes first in hostname -I -----------------------
run "" "172.17.0.1 10.0.0.5 198.51.100.20" ""
check "a public address after private ones is found" found_is 198.51.100.20

# --- Google Cloud: a private address on the VM, the public one in metadata ----
run 10.128.0.2 "10.128.0.2 172.17.0.1" 34.120.5.9
check "a Google Cloud VM finds its external IP" found_is 34.120.5.9
check "a Google Cloud VM asks the metadata server" asked_metadata
check "a Google Cloud VM sends the metadata header" grep -q 'Metadata-Flavor: Google' "$FAKE_CALLS"

# --- AWS, Azure: only a private address, no Google metadata -------------------
run 172.31.5.6 172.31.5.6 ""
check "a server behind its provider's NAT finds nothing" found_is ""

# --- A metadata answer that is not an address is ignored ----------------------
run 10.0.0.2 10.0.0.2 "<html>Proxy login</html>"
check "a web page instead of an address is ignored" found_is ""
run 10.0.0.2 10.0.0.2 10.0.0.2
check "a private address from metadata is ignored" found_is ""

# --- Nothing at all, not even ip or hostname ----------------------------------
run "" "" ""
check "a server with no addresses finds nothing" found_is ""

check "no outside service is ever asked" no_outside_call

echo "public-ip.test.sh: $passed checks passed"
