#!/usr/bin/env bash
# Updates LinkTrack to the newest code on the current branch:
#   sudo ./scripts/server/update.sh
# Takes a backup, pulls, rebuilds, checks the settings, and restarts. Database
# changes are applied by the migrate step before the app starts.
set -euo pipefail
# shellcheck source=scripts/server/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
require_root

say "Backing up before the update"
backup_now

say "Getting the newest code"
# The checkout belongs to the user who cloned it; pull as them.
owner="$(stat -c %U "$REPO_DIR")"
sudo -u "$owner" git -C "$REPO_DIR" pull --ff-only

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
