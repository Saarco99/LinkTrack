#!/usr/bin/env bash
# Moves LinkTrack to a new web address:
#   sudo ./scripts/server/move-domain.sh linktrack.example.com
# Point the new name's DNS A record at this server first, and keep the old
# name pointing here too: links that were already sent use it.
set -euo pipefail
# shellcheck source=scripts/server/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

new="${1:-}"
new="${new#https://}"
new="${new#http://}"
new="$(echo "${new%%/*}" | tr '[:upper:]' '[:lower:]')"
[[ "$new" =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]] || fail "give the new web address, for example: sudo $0 linktrack.example.com"
require_root "$new"

ENV_FILE="$REPO_DIR/.env"
[ -f "$ENV_FILE" ] || fail "no .env here: install LinkTrack first with scripts/server/install.sh"
old="$(env_value LINKTRACK_DOMAIN)"
[ -n "$old" ] || fail ".env has no LINKTRACK_DOMAIN"
[ "$new" != "$old" ] || fail "LinkTrack already uses $new"

address_of() { (getent ahostsv4 "$1" || true) | awk 'NR==1 {print $1}'; }
new_ip="$(address_of "$new")"
old_ip="$(address_of "$old")"
[ -n "$new_ip" ] || fail "$new does not point anywhere yet. Add its DNS A record, wait a few minutes and run this again. Nothing was changed."
[ "$new_ip" = "$old_ip" ] ||
  fail "$new points to $new_ip, but $old points to ${old_ip:-nothing}. Both must point to this server. Nothing was changed."

# Every earlier address stays answered, except one we are moving back to.
previous="$old"
for name in $(env_value LINKTRACK_OLD_DOMAIN | tr ',' ' '); do
  [ "$name" = "$new" ] || [ "$name" = "$old" ] || previous="$previous, $name"
done

say "Changing the address from $old to $new"
copy="$ENV_FILE.before-move-$(date -u +%Y%m%d%H%M%S)"
cp -p "$ENV_FILE" "$copy"
# Written over the same file, which keeps its owner and its private permissions.
awk -v new="$new" -v previous="$previous" '
  /^LINKTRACK_DOMAIN=/ { print "LINKTRACK_DOMAIN=" new; print "LINKTRACK_OLD_DOMAIN=" previous; next }
  /^LINKTRACK_OLD_DOMAIN=/ { next }
  /^APP_URL=/ { print "APP_URL=https://" new; next }
  { print }
' "$copy" >"$ENV_FILE"
echo "The settings from before are in $copy"

say "Restarting"
compose up -d

say "Moved"
echo "Open https://$new (the first visit can take a minute, while it gets its HTTPS certificate)."
echo "Keep $old pointing at this server: links that were already sent use it."
