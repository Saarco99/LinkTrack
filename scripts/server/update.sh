#!/usr/bin/env bash
# Updates LinkTrack to the newest code on the current branch:
#   sudo ./scripts/server/update.sh
# Takes a backup, pulls, rebuilds, checks the settings, and restarts. Database
# changes are applied by the migrate step before the app starts.
set -euo pipefail
# shellcheck source=scripts/server/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
require_root

# The checkout belongs to the user who cloned it; use git as them.
owner="$(stat -c %U "$REPO_DIR")"

if [ "${1:-}" != --pulled ]; then
  say "Backing up before the update"
  backup_now

  say "Getting the newest code"
  sudo -u "$owner" git -C "$REPO_DIR" pull --ff-only
  # Bash would go on with this script as it was before the pull, which may not
  # fit the new code.
  exec "$BASH" "${BASH_SOURCE[0]}" --pulled
fi

say "Rebuilding"
# The admin health screen shows which code is running.
APP_VERSION="$(sudo -u "$owner" git -C "$REPO_DIR" rev-parse --short HEAD)"
export APP_VERSION
compose build
check_settings

say "Restarting"
compose up -d --remove-orphans
clean_up_disk

compose ps
say "Updated"
