#!/usr/bin/env bash
# Installs LinkTrack on a fresh Ubuntu or Debian server (for example a Google
# Cloud VM), with HTTPS and nightly backups. Run it from the cloned repo:
#   sudo ./scripts/server/install.sh
# Safe to run again: it keeps an existing .env and only adds what is missing.
# docs/DEPLOY.md walks through the whole setup.
set -euo pipefail
# shellcheck source=scripts/server/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
require_root

[ -r /etc/os-release ] || fail "this script supports Ubuntu and Debian only"
# shellcheck disable=SC1091
. /etc/os-release
case "${ID:-}" in
  ubuntu | debian) ;;
  *) fail "this script supports Ubuntu and Debian only (found ${ID:-unknown})" ;;
esac

# --- Docker -----------------------------------------------------------------
if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
  say "Installing Docker (from Docker's own package repository)"
  apt-get update -q
  apt-get install -y -q ca-certificates curl openssl
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/$ID/gpg" -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  codename="${UBUNTU_CODENAME:-$VERSION_CODENAME}"
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/$ID $codename stable" \
    >/etc/apt/sources.list.d/docker.list
  apt-get update -q
  apt-get install -y -q docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
systemctl enable --now docker >/dev/null

# gpg encrypts the off-site backup copies. Most images already have it.
if ! command -v gpg >/dev/null; then
  say "Installing gpg (for encrypted off-site backups)"
  { apt-get update -q && apt-get install -y -q gnupg; } ||
    echo "Warning: could not install gpg. Off-site backups need it: sudo apt-get install -y gnupg"
fi

# --- Memory -----------------------------------------------------------------
# Building the app needs about 3 GB of memory. Small VMs get a swap file so
# the build does not run out of memory.
mem_kb="$(awk '/MemTotal/ {print $2}' /proc/meminfo)"
if [ "$mem_kb" -lt 3500000 ] && [ "$(swapon --show --noheadings | wc -l)" -eq 0 ]; then
  say "Adding a 4 GB swap file (this server has little memory)"
  fallocate -l 4G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
fi

# --- Settings (.env) --------------------------------------------------------
external_ip() {
  # Google Cloud's metadata server knows the VM's public address; nothing
  # leaves Google's network for this.
  curl -fs -m 3 -H "Metadata-Flavor: Google" \
    "http://metadata.google.internal/computeMetadata/v1/instance/network-interfaces/0/access-configs/0/external-ip" ||
    true
}

if [ ! -f "$REPO_DIR/.env" ]; then
  say "Creating settings"
  domain="${LINKTRACK_DOMAIN:-}"
  if [ -z "$domain" ]; then
    echo "Which web address should LinkTrack use? For example: promo.yourname.com"
    echo "Point that name's DNS A record at this server's public IP first."
    ip="$(external_ip)"
    [ -n "$ip" ] && echo "This server's public IP is $ip."
    read -r -p "Web address: " domain
  fi
  domain="${domain#https://}"
  domain="${domain#http://}"
  domain="${domain%%/*}"
  [[ "$domain" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || fail "\"$domain\" is not a web address like promo.yourname.com"

  # Only this address can create the first account, so nobody who finds the
  # new address before you can claim the instance.
  owner="${LINKTRACK_OWNER_EMAIL:-}"
  if [ -z "$owner" ]; then
    echo "Which email will you sign up with? Only this address can create the first account."
    read -r -p "Your email: " owner
  fi
  owner="$(echo "$owner" | tr -d '[:space:]')"
  [[ "$owner" =~ ^[^@]+@[^@]+\.[A-Za-z]{2,}$ ]] || fail "\"$owner\" is not an email address"

  umask 077
  cat >"$REPO_DIR/.env" <<ENV
# Written by scripts/server/install.sh on $(date -u +%Y-%m-%d).
# Keep a copy of this file somewhere safe (a password manager): without
# ENCRYPTION_KEY, saved mailbox passwords cannot be read after a restore.
LINKTRACK_DOMAIN=$domain
APP_URL=https://$domain
AUTH_SECRET=$(openssl rand -base64 48 | tr -d '\n')
ENCRYPTION_KEY=$(openssl rand -base64 32 | tr -d '\n')
POSTGRES_PASSWORD=$(openssl rand -hex 24)
# The only address that can create the first account.
OWNER_EMAIL=$owner
# true lets other artists create their own accounts. Set the instance mailer
# below first, so every new account must confirm its email address.
ALLOW_SIGNUP=false
LOG_LEVEL=info
NEXT_TELEMETRY_DISABLED=1

# Nightly backups (scripts/server/backup.sh): days to keep on this server,
# and an optional Google Cloud Storage bucket to copy them to, encrypted with
# the passphrase (docs/DEPLOY.md, Off-site backups).
BACKUP_KEEP_DAYS=3
# BACKUP_GCS_BUCKET=my-linktrack-backups
# BACKUP_GCS_PASSPHRASE=
# BACKUP_GCS_KEEP_DAYS=30

# The instance mailer for account emails (see .env.example), for example a
# dedicated Gmail account with an app password:
# SYSTEM_SMTP_HOST=smtp.gmail.com
# SYSTEM_SMTP_PORT=465
# SYSTEM_SMTP_SECURITY=tls
# SYSTEM_SMTP_USERNAME=
# SYSTEM_SMTP_PASSWORD=
# SYSTEM_MAIL_FROM=
# SYSTEM_MAIL_FROM_NAME=LinkTrack

# "Continue with Google" (docs/DEPLOY.md, section 5):
# GOOGLE_CLIENT_ID=
# GOOGLE_CLIENT_SECRET=
# "Connect Gmail" in Email settings (docs/DEPLOY.md, section 5a):
# GMAIL_CONNECT_ENABLED=false
# "Connect SoundCloud" in Settings, Profile (docs/DEPLOY.md, section 5b):
# SOUNDCLOUD_CLIENT_ID=
# SOUNDCLOUD_CLIENT_SECRET=
ENV
  owner="$(stat -c %U "$REPO_DIR")"
  chown "$owner" "$REPO_DIR/.env"
  echo "Saved $REPO_DIR/.env"
fi

domain="$(env_value LINKTRACK_DOMAIN)"
[ -n "$domain" ] || fail ".env has no LINKTRACK_DOMAIN. Add LINKTRACK_DOMAIN=promo.yourname.com and run this again."
[ "$(env_value APP_URL)" = "https://$domain" ] ||
  fail "APP_URL in .env must be https://$domain so links in emails work"

ip="$(external_ip)"
resolved="$( (getent ahostsv4 "$domain" || true) | awk 'NR==1 {print $1}')"
if [ -n "$ip" ] && [ "$resolved" != "$ip" ]; then
  echo "Warning: $domain points to ${resolved:-nothing}, but this server is $ip."
  echo "HTTPS will not work until the DNS A record points here (changes can take an hour)."
fi

# --- Start ------------------------------------------------------------------
say "Building and starting LinkTrack (the first build takes 5 to 15 minutes)"
compose up -d --build --remove-orphans

# --- Nightly backups --------------------------------------------------------
say "Scheduling nightly backups at 03:30"
cat >/etc/systemd/system/linktrack-backup.service <<UNIT
[Unit]
Description=Back up LinkTrack (database and uploads)
Requires=docker.service
After=docker.service

[Service]
Type=oneshot
ExecStart=$REPO_DIR/scripts/server/backup.sh
UNIT
cat >/etc/systemd/system/linktrack-backup.timer <<'UNIT'
[Unit]
Description=Nightly LinkTrack backup

[Timer]
OnCalendar=*-*-* 03:30:00
RandomizedDelaySec=15m
# Runs a missed backup after the server was off at 03:30.
Persistent=true

[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now linktrack-backup.timer >/dev/null

# --- Check ------------------------------------------------------------------
say "Waiting for https://$domain (HTTPS certificate included)"
for _ in $(seq 1 60); do
  if curl -fs -m 5 "https://$domain/api/health" >/dev/null; then
    say "LinkTrack is running at https://$domain"
    echo "Open it and create your account with the email you gave above."
    echo "Backups: $BACKUP_DIR, every night (sudo systemctl list-timers linktrack-backup.timer)."
    echo "Update later with: sudo ./scripts/server/update.sh"
    exit 0
  fi
  sleep 5
done
echo
echo "LinkTrack started, but https://$domain does not answer yet. Check that:"
echo "  1. the VM allows HTTP and HTTPS traffic (Google Cloud: edit the VM, tick both boxes)"
echo "  2. $domain points to this server's IP"
echo "Then see the logs: sudo docker compose -f docker-compose.yml -f deploy/docker-compose.server.yml logs caddy web"
exit 1
