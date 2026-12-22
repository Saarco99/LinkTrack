# Run LinkTrack

This guide puts LinkTrack on a Linux server with your own web address and
HTTPS, or on your own Mac or Windows PC. Every command is shown in full: copy
it, paste it, press Enter.

## 1. Choose how to run it

| Where | Good for | You need |
|---|---|---|
| **[A Linux server](#2-a-linux-server)** | Sending real promos. DJs and labels open their listening links from anywhere, over HTTPS, on your own web address. Nightly backups. | A small server from any provider (about $5 a month), a web address you own, about 30 minutes |
| **[Your own Mac](#3-your-own-mac)** | Trying LinkTrack out, or using it alone on one computer | Docker Desktop, about 10 GB of free disk |
| **[Your own Windows PC](#4-your-own-windows-pc)** | The same as the Mac | Docker Desktop with WSL 2, about 10 GB of free disk |

On your own computer LinkTrack lives at `http://localhost:3000`, which only
that computer can open. Listening links you send from there do not work for
anyone else, so use a server once you send promos.

LinkTrack is under the [Functional Source License](../LICENSE). Running it for
your own use is fine. Offering it to other people as a hosted service is not
allowed.

A copy you run yourself is a **personal copy**: it has one account and
everything in Basic. The first person to sign up gets that account, and sign-up
then closes, whatever `ALLOW_SIGNUP` says. The Pro and Max extras and plans are
not part of a personal copy. Teams, labels and managers use
[linktrack.app](https://linktrack.app), which runs with a licence (see
[Personal copy and licence](#personal-copy-and-licence)).

## 2. A Linux server

This works with any provider: Hetzner, DigitalOcean, Google Cloud, AWS, or a
server at home. You need:

- **Ubuntu 22.04 or 24.04, or Debian 12** (the install script checks this)
- **2 GB of memory** or more. With less than about 3.5 GB the script adds swap
  memory, so the build does not run out.
- **20 GB of disk** or more. Uploads are kept three times over by the backups,
  so add about 4 GB for every 1 GB of audio you expect.
- **A web address you own**, such as `promo.yourname.com`. Any domain
  registrar works; you only add one DNS record.
- **Ports 80 and 443 open** to the internet (step 3).

### Step 1: Get a server

Create a server with one of the systems above in your provider's control
panel, and note its **public IP address** (the panel shows it). Ask for a
static (fixed) IP if the provider offers one, so the address does not change
when the server restarts. Google Cloud has its own steps:
[Create the VM](#create-the-vm).

### Step 2: Point your web address at the server

At your domain registrar, add a DNS record:

| Type | Name | Value |
|---|---|---|
| A | `promo` (for promo.yourname.com) | the server's public IP |

It can take a few minutes to an hour to work. At Cloudflare, set the record to
**DNS only** (grey cloud), so the server can get its own HTTPS certificate.

Use a domain you own. Free shared addresses such as `duckdns.org` or
`sslip.io` work for a test, but spam filters distrust them: most emails that
link to one land in spam, both account emails and promos. LinkTrack's Inbox
check warns about this before you send.

### Step 3: Open ports 80 and 443

The server must accept web traffic on port **80** (HTTP, used to get the
certificate) and **443** (HTTPS), from anywhere. Where that is set depends on
the provider:

| Provider | What to do |
|---|---|
| Google Cloud | Tick **Allow HTTP traffic** and **Allow HTTPS traffic** on the VM (when creating it, or later under **Edit**) |
| Hetzner Cloud | Nothing, unless you attached a firewall: then add inbound rules for TCP 80 and TCP 443 |
| DigitalOcean | Nothing, unless you attached a Cloud Firewall: then allow inbound HTTP and HTTPS |
| AWS EC2 | In the instance's security group, add inbound rules for HTTP (80) and HTTPS (443) from anywhere |
| AWS Lightsail | On the instance's **Networking** tab, add a rule for HTTPS (443); HTTP is open by default |
| A server at home | On your router, forward ports 80 and 443 to the server. Some home connections block port 80 or change their IP: ask your internet provider |

You also need port 22 (SSH) to log in. Providers open it by default.

### Step 4: Connect and install

Open a terminal on the server. Most providers have a **Console** or **SSH**
button in the control panel. From your own computer's terminal it is
`ssh root@your-server-ip` (Hetzner, DigitalOcean) or `ssh ubuntu@your-server-ip`
(AWS, Ubuntu images).

> **Logged in as root?** Hetzner and DigitalOcean log you in as `root`, and a
> Debian server may have no `sudo`. Install it with `apt-get install -y sudo`,
> or leave `sudo` out of every command in this guide.

Some images come without git, so install it first:

```bash
sudo apt-get update && sudo apt-get install -y git
```

If the repository is **private**, give the server a read-only deploy key: run the two lines below, copy the line that starts with `ssh-ed25519`, and add it on GitHub under the repository's **Settings → Deploy keys → Add deploy key** (leave **Allow write access** unticked).

```bash
ssh-keygen -t ed25519 -N "" -f ~/.ssh/id_ed25519 -C linktrack-server
cat ~/.ssh/id_ed25519.pub
```

Then download LinkTrack and install it. For a private repository use `git@github.com:Saarco99/LinkTrack.git` as the address, and answer `yes` when SSH asks about github.com.

```bash
git clone https://github.com/Saarco99/LinkTrack.git
cd LinkTrack
sudo ./scripts/server/install.sh
```

The script asks for your web address and the email you will sign up with,
then:

1. installs Docker
2. adds swap memory on small servers, so the build does not run out of memory
3. writes the settings file `.env` with new random secrets
4. builds and starts LinkTrack with HTTPS (a free Let's Encrypt certificate);
   the first build takes 5 to 15 minutes
5. schedules a backup every night at 03:30

To answer the two questions ahead of time, run it as
`sudo LINKTRACK_DOMAIN=promo.yourname.com LINKTRACK_OWNER_EMAIL=you@example.com ./scripts/server/install.sh`.
The script is safe to run again: it keeps an existing `.env`.

The script also shows the server's public IP and warns when your web address
points somewhere else. Some providers (AWS and Azure, for example) give the
server only a private address, so it cannot see its public one: then the
script asks you to type the public IP from the control panel. Press Enter to
skip that check.

If it ends with "does not answer yet", check step 2 and step 3, then run it
again.

### Step 5: Create your account and save the settings

When the script prints **"LinkTrack is running at https://…"**, open that
address and create your account with the email you gave the install. Only that
address can create the first account, so nobody else can claim a new instance.

**Save a copy of `.env`** (for example in a password manager):
`cat ~/LinkTrack/.env`. Without its `ENCRYPTION_KEY`, saved mailbox passwords
cannot be read after moving to a new server.

### Step 6: Next steps

- Make your account the site admin: [Admin area](#admin-area).
- Add a mailbox for sign-up and password emails, and for server alerts:
  [Account emails](#account-emails).
- Other extras, such as Google sign-in: [section 5](#5-optional-extras).

### Updating

```bash
cd ~/LinkTrack
sudo ./scripts/server/update.sh
```

It backs up, pulls the newest code, rebuilds and restarts. Database changes
are applied automatically.

### Backups

Every night, and before every update, the server saves the database and
uploaded audio to `/var/backups/linktrack/<date>/`. It keeps the 2 newest
backups and the newest one of each of the last 3 days (`BACKUP_KEEP_DAYS` in
`.env`), and removes the others. A backup that fails never removes an older
one. Then it frees disk space: it keeps at most 3 GB of build leftovers (the
newest build's, so the next update is quick), system logs under 200 MB, and
deletes rotated log files older than a week. `update.sh` does the same after
each update, and each container keeps at most 30 MB of logs.

**Disk use of backups.** Each backup is about the size of the uploaded audio
and artwork plus the database. At most `BACKUP_KEEP_DAYS` + 2 backups are kept,
however many updates you run: with the default 3 days, about 5 × (uploads +
database). With 400 MB of uploads that is about 2.5 GB. To use less, lower
`BACKUP_KEEP_DAYS` in `.env` (0 keeps only the 2 newest); the next backup
removes the rest. `sudo du -sh /var/backups/linktrack` shows what they use now.

A backup on the same server does not survive losing the server. Copy
`/var/backups/linktrack` somewhere else now and then, or, on Google Cloud, turn
on [Off-site backups](#off-site-backups-google-cloud).

Commands:

```bash
sudo ./scripts/server/backup.sh                    # back up now
sudo systemctl list-timers linktrack-backup.timer  # when the next backup runs
sudo ./scripts/server/restore.sh                   # list backups
sudo ./scripts/server/restore.sh 2026-12-17T0330Z  # put one back (asks you to type RESTORE)
```

Restore replaces everything with the backup, after first taking a safety
backup of the current state.

### Change the web address

To move a running site, for example from a free test address to your own domain:

1. At your domain registrar, add an **A** record for the new address with the
   server's public IP. At Cloudflare, set it to **DNS only** (grey cloud), so
   the server can get its own HTTPS certificate.
2. If you use Google sign-in, add the new address next to the old one in
   Google Cloud: the authorized domain, the JavaScript origin and the redirect
   URI ([Sign in with Google](#5-sign-in-with-google-optional-free)).
   If you use Connect SoundCloud, change its redirect URI at SoundCloud too
   ([5b](#5b-connect-soundcloud-optional-free-needs-soundcloud-artist-pro)); SoundCloud keeps one per app.
3. On the server:

   ```bash
   cd ~/LinkTrack
   sudo ./scripts/server/move-domain.sh linktrack.example.com
   ```

It checks that the new address points at this server before it changes
anything, and keeps a copy of the old `.env`. Everyone signs in again once.

Keep the old address pointing at the server. Listening links that were already
sent use it, and they open on the new address by themselves.

## 3. Your own Mac

1. **Install Docker Desktop** from
   [docker.com/products/docker-desktop](https://www.docker.com/products/docker-desktop/)
   (choose **Apple chip** or **Intel chip**, as **Apple menu → About This Mac**
   shows). It is free for personal use and small businesses. Open it once and
   wait until it says it is running.
2. **Open Terminal** (Applications → Utilities) and paste this line. If the
   Mac asks to install the "command line developer tools" for `git`, click
   **Install** and run the line again.

   ```bash
   git clone https://github.com/Saarco99/LinkTrack.git && cd LinkTrack && ./scripts/quickstart.sh
   ```

   It checks that Docker is running, makes the settings file (`.env`) with new
   random secrets, starts LinkTrack (5 to 15 minutes the first time, while it
   builds) and prints the address to open when it answers.
3. **Open [http://localhost:3000](http://localhost:3000)** and create your
   account. Keep a copy of `.env` (in the `LinkTrack` folder) somewhere safe:
   without its `ENCRYPTION_KEY`, saved mailbox passwords cannot be read after a
   restore.

To start LinkTrack again later, run `./scripts/quickstart.sh` in the
`LinkTrack` folder; it keeps your `.env` as it is.

### Or set it up by hand on a Mac

Instead of steps 2 and 3 above:

1. **Download LinkTrack** in Terminal:

   ```bash
   git clone https://github.com/Saarco99/LinkTrack.git
   cd LinkTrack
   ```

2. **Make the settings file** with new random secrets. Paste these four lines
   as they are:

   ```bash
   cp .env.example .env
   sed -i '' "s|^AUTH_SECRET=.*|AUTH_SECRET=$(openssl rand -base64 48 | tr -d '\n')|" .env
   sed -i '' "s|^ENCRYPTION_KEY=.*|ENCRYPTION_KEY=$(openssl rand -base64 32)|" .env
   sed -i '' "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 24)|" .env
   ```

   These are the only values LinkTrack needs: `AUTH_SECRET`, `ENCRYPTION_KEY`,
   `POSTGRES_PASSWORD`, and `APP_URL`, which is already `http://localhost:3000`.
   Keep a copy of `.env` somewhere safe: without its `ENCRYPTION_KEY`, saved
   mailbox passwords cannot be read after a restore.

3. **Start it.** The first time takes 5 to 15 minutes while it builds:

   ```bash
   docker compose up -d --build
   ```

4. **Open [http://localhost:3000](http://localhost:3000)** and create your
   account. The first account on a new instance always gets in.

If port 3000 is taken, add `WEB_PORT=3001` to `.env`, set
`APP_URL=http://localhost:3001`, and start it again. If the build stops with
"killed" or "out of memory", give Docker more memory under **Docker Desktop →
Settings → Resources** (4 GB or more).

### Everyday commands (Mac and Windows)

Run these in the `LinkTrack` folder, in Terminal on a Mac or PowerShell on
Windows. Docker Desktop must be running.

| To | Run |
|---|---|
| Stop LinkTrack (your data stays) | `docker compose stop` |
| Start it again | `docker compose up -d` |
| Update to the newest version (back up first) | `git pull` then `docker compose up -d --build` |
| Make your account the admin | `docker compose run --rm migrate node dist/admin-grant.cjs you@example.com` |
| Reset a forgotten password | `docker compose run --rm migrate node dist/auth-reset-password.cjs you@example.com` |
| See what went wrong | `docker compose logs --tail 100 web worker` |

LinkTrack starts by itself whenever Docker Desktop starts. Never run
`docker compose down -v`: the `-v` deletes all tracks, contacts and stats.

**Back up** (the database, then the uploaded audio and pictures, into the
`LinkTrack` folder):

```bash
docker compose exec postgres pg_dump -U linktrack -d linktrack --format=custom -f /tmp/linktrack.dump
docker compose cp postgres:/tmp/linktrack.dump ./linktrack-database.dump
docker run --rm -v linktrack_uploads:/data:ro -v "${PWD}:/backup" alpine:3 tar -C /data --exclude=./.marked -czf /backup/linktrack-uploads.tar.gz .
```

Copy the two files and `.env` somewhere else, such as an external drive.

**Restore** a backup made this way. It replaces everything in LinkTrack, and
needs the `.env` from the same install:

```bash
docker compose stop web worker
docker compose cp ./linktrack-database.dump postgres:/tmp/linktrack.dump
docker compose exec postgres pg_restore -U linktrack -d linktrack --clean --if-exists --no-owner /tmp/linktrack.dump
docker run --rm -v linktrack_uploads:/data -v "${PWD}:/backup" alpine:3 sh -c "find /data -mindepth 1 -delete && tar -C /data -xzf /backup/linktrack-uploads.tar.gz"
docker compose up -d
```

## 4. Your own Windows PC

1. **Install Docker Desktop** from
   [docker.com/products/docker-desktop](https://www.docker.com/products/docker-desktop/).
   Keep **Use WSL 2** ticked during the install. If it says WSL needs
   installing or updating, open **PowerShell as administrator**, run
   `wsl --install`, and restart the PC. Open Docker Desktop and wait until it
   says it is running.
2. **Install [Git for Windows](https://git-scm.com/download/win)** with its
   default choices. (Or, without git: on the GitHub page press **Code →
   Download ZIP** and unpack it; you then update by downloading a new ZIP and
   copying your `.env` into it. In step 3, open PowerShell in the unpacked
   folder and run only the part after the last `;`.)
3. **Open PowerShell** (Start menu, type PowerShell) and paste this line. The
   `core.autocrlf=false` part keeps the files' line endings as they are, the
   way the Linux containers expect them:

   ```powershell
   git clone --config core.autocrlf=false https://github.com/Saarco99/LinkTrack.git; cd LinkTrack; powershell -ExecutionPolicy Bypass -File scripts\quickstart.ps1
   ```

   It checks that Docker is running, makes the settings file (`.env`) with new
   random secrets, starts LinkTrack (5 to 15 minutes the first time, while it
   builds) and prints the address to open when it answers.
4. **Open [http://localhost:3000](http://localhost:3000)** and create your
   account. Keep a copy of `.env` (in the `LinkTrack` folder) somewhere safe;
   open it with `notepad .env` to change a setting.

To start LinkTrack again later, run
`powershell -ExecutionPolicy Bypass -File scripts\quickstart.ps1` in the
`LinkTrack` folder; it keeps your `.env` as it is.

### Or set it up by hand on Windows

Instead of steps 3 and 4 above:

1. **Download LinkTrack** in PowerShell:

   ```powershell
   git clone --config core.autocrlf=false https://github.com/Saarco99/LinkTrack.git
   cd LinkTrack
   ```

2. **Make the settings file** with new random secrets. Windows has no
   `openssl`, so PowerShell makes them. Paste these lines as they are:

   ```powershell
   Copy-Item .env.example .env
   function New-Bytes($n) { $b = New-Object byte[] $n; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); $b }
   $auth = [Convert]::ToBase64String((New-Bytes 48))
   $key = [Convert]::ToBase64String((New-Bytes 32))
   $db = -join ((New-Bytes 24) | ForEach-Object { $_.ToString('x2') })
   $file = Join-Path $PWD '.env'
   $text = [IO.File]::ReadAllText($file)
   $text = $text -replace '(?m)^AUTH_SECRET=.*$', "AUTH_SECRET=$auth" -replace '(?m)^ENCRYPTION_KEY=.*$', "ENCRYPTION_KEY=$key" -replace '(?m)^POSTGRES_PASSWORD=.*$', "POSTGRES_PASSWORD=$db"
   [IO.File]::WriteAllText($file, $text)
   ```

   The same four values as on a Mac are the only ones needed. To change `.env`
   later, open it with `notepad .env`. Keep a copy of it somewhere safe.

3. **Start it** (5 to 15 minutes the first time) and open it:

   ```powershell
   docker compose up -d --build
   Start-Process http://localhost:3000
   ```

   Create your account there.

Stopping, updating, backing up and restoring work with the same commands as on
a Mac: see [Everyday commands](#everyday-commands-mac-and-windows).

## 5. Optional extras

Each extra is a few lines in `.env`. After changing `.env`, apply it: on a
server run `sudo ./scripts/server/update.sh` in `~/LinkTrack`; on your own
computer run `docker compose up -d`. In the steps below, `your-address` means
your web address, such as `promo.yourname.com`.

### Account emails

For sign-up confirmation and password reset emails, and for
[email alerts](#email-alerts) when the server has a problem, add the instance
mailer to `.env`. On a server, open it with `nano ~/LinkTrack/.env`: the lines
are already there, commented out. Any email provider that offers SMTP works; a
dedicated Gmail account with an app password is one way. `.env.example` lists
every setting.

### 5. Sign in with Google (optional, free)

Adds a "Continue with Google" button to the sign-in and sign-up pages. Google
only tells LinkTrack the person's name and email.

1. In the [Google Cloud console](https://console.cloud.google.com) (a free
   project is enough, wherever LinkTrack runs), open **Google Auth Platform** (APIs & Services → OAuth
   consent screen). Fill in the app name `LinkTrack` and your support email,
   choose **External**, and finish. Under **Branding**, set the home page to
   `https://your-address`, the privacy policy to `https://your-address/privacy`,
   and add `your-address` as an authorized domain. Then, under **Audience**,
   click **Publish app**.
2. Open **Clients → Create client**, choose **Web application**, and add:
   - Authorized JavaScript origin: `https://your-address`
   - Authorized redirect URI: `https://your-address/api/auth/callback/google`
3. Copy the client ID and secret into `.env` as `GOOGLE_CLIENT_ID` and
   `GOOGLE_CLIENT_SECRET`, then apply it (see the start of this section).

New Google accounts follow the same sign-up rule as everyone else
(`ALLOW_SIGNUP`). A Google account joins an existing LinkTrack account with the
same email only when that email was confirmed in LinkTrack. An account with
two-step sign-in must keep using its password and code.

### 5a. Connect Gmail (optional, needs Google's review for the public)

Lets artists connect their Gmail in Account → Email with one button, instead
of creating an app password. LinkTrack asks Google only for permission to
**send** (the `gmail.send` scope) plus which address was connected; it can
never read anyone's email. It uses the same Google client as Sign in with Google
above.

1. Do [Sign in with Google](#5-sign-in-with-google-optional-free) first (the Google client and its ID and secret in `.env`).
2. In Google Cloud, open **APIs & Services → Library**, search for
   **Gmail API** and click **Enable**.
3. In **Google Auth Platform → Data Access**, click **Add or remove scopes**,
   tick `.../auth/gmail.send` ("Send email on your behalf"), and save. Do not
   add `https://mail.google.com/` or any read scope.
4. In **Clients**, open the web client and add a second authorized redirect
   URI: `https://your-address/api/email/gmail/callback`.
5. Add `GMAIL_CONNECT_ENABLED=true` to `.env` and apply it. The worker gets the Google client too,
   because it sends the emails.
6. **Before strangers can use it freely, Google must verify the app.**
   `gmail.send` is a *sensitive* scope. Google asks for (checked 2026-12-20,
   developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification):
   - proof that you own the web address, through Google Search Console, with a
     Google account that is an Owner or Editor of the project;
   - a public home page, and a privacy policy on the same domain that says how
     LinkTrack uses, stores and shares Google data. **The built-in privacy page
     does not mention Connect Gmail yet**: add it under Admin → Legal pages;
   - the app name, logo and contact details, checked with **Verify Branding**
     and published;
   - a written reason for `gmail.send`, and why a narrower scope is not enough
     (it sends the promos the artist approved, from the artist's own address);
   - an unlisted YouTube video, in English, of Connect Gmail from start to
     finish: the consent page with the app name and the client ID visible in
     the address bar, then LinkTrack sending an email.

   Submit it in **Google Auth Platform → Verification Center**. Google says the
   review can take up to 10 days.
7. **Until then,** it depends on the publishing status on the **Audience** page:
   - **Testing:** only the Google accounts you list under **Test users** (up to
     100) can connect, and each connection **stops after 7 days**; they then
     see "Connect Gmail again".
   - **In production** (Sign in with Google has you publish for Google sign-in): anyone
     can connect, but sees Google's "unverified app" warning first, and only 100
     new people in total can ever do so. That count cannot be reset, so do not
     open it to the public before verification. Anyone who connected during
     Testing must connect again.

If Google withdraws the permission (the artist removed it in their Google
Account, changed their password, or 7 days ran out in Testing), sending from
that account pauses and Account → Email shows "Connect Gmail again". Emails
waiting to go out stay queued.

Connect Gmail cannot read mail, so artists mark replies by hand. With an app
password on the same screen, LinkTrack also looks for replies in their inbox,
but **nobody has checked yet that it finds them**: Gmail may replace the
Message-ID that replies are matched by (docs/PROJECT_CONTEXT.md §3.3). To check
with your own account: connect it, send yourself a test email, open it in Gmail
and choose **Show original**. If the Message-ID ends in `@mail.gmail.com`,
Gmail replaced it and replies will not be found. If it still ends in the domain
of your own address, matching can work: send a promo to a second address of
yours, answer it from there, and see if it becomes Replied.

Turning `GMAIL_CONNECT_ENABLED` off hides the button; already connected
accounts keep sending as long as the Google client is set.

### 5b. Connect SoundCloud (optional, free, needs SoundCloud Artist Pro)

Lets artists see which of **their own contacts** follow them on SoundCloud, or
liked, reposted or commented on their tracks there. LinkTrack only reads, through
SoundCloud's official API; it never posts, likes, follows or sends messages. It
cannot show who played a track: nobody can, through SoundCloud's API.

You need one "app key" from SoundCloud for the whole server. SoundCloud gives
keys only to accounts with an **Artist Pro** plan (checked 2026-12-20,
developers.soundcloud.com/docs/api/register-app).

1. Sign in to soundcloud.com with your Artist Pro account and open
   **https://soundcloud.com/you/apps**. Choose to register a new app.
2. Fill in:
   - **Name:** the name of your site, for example "Promo desk". It must
     **not** contain the word "SoundCloud" (their rule).
   - **Website:** your address, for example `https://promo.yourname.com`.
   - **Redirect URI:** `https://your-address/api/soundcloud/callback`, with
     your own address. It must match exactly, `https://` included.
   - **Description:** for example "Shows an artist which of their contacts
     follow them or liked their tracks. Read only."
3. Accept SoundCloud's API terms and save. SoundCloud shows a **Client ID** and
   a **Client Secret**. Keep the secret private, like a password.

   Another way, if you are comfortable with a terminal: SoundCloud's own helper
   registers the app from your computer, signed in through your browser:
   `curl -fsSL https://raw.githubusercontent.com/soundcloud/api/master/scripts/sc-api-auth.mjs | node --input-type=module - --remote --name "Promo desk" --website https://your-address --description "Read only"`.
   Its `update-redirect --redirect-uri https://your-address/api/soundcloud/callback`
   command changes the redirect URI later.
4. On the server, add both to `.env`:

   ```
   SOUNDCLOUD_CLIENT_ID=the-client-id
   SOUNDCLOUD_CLIENT_SECRET=the-client-secret
   ```

   and apply it. The **Connect SoundCloud** box then
   shows under Account → Profile, the guide explains it, and the built-in
   privacy page gets a paragraph about it.
5. Try it with your own account: Connect SoundCloud, wait a minute, then open
   a contact whose SoundCloud profile is saved.

**What SoundCloud's terms ask of you, the person who runs the server**
(developers.soundcloud.com/docs/api/terms-of-use, read 2026-12-20):

- **A privacy policy that covers it.** The built-in privacy page does. If you
  published your own under Admin → Legal pages, add a paragraph like the
  built-in one.
- **No charge for it.** Connect SoundCloud must stay on every plan, the free
  one included, because the terms forbid selling what SoundCloud already shows
  for free.
- **No history.** SoundCloud allows only "session-based caching", so results
  last for the artist's sign-in and at most 12 hours. Do not change that
  without SoundCloud's written permission.
- **Never feed it to AI**, and never use it to send promos nobody asked for.
- **A data breach** that touches SoundCloud data must be reported to
  SoundCloud within 24 hours.
- **The SoundCloud logo** that LinkTrack shows is SoundCloud's own, unaltered.

**One key, one budget.** SoundCloud limits each app, not each artist: about
100 requests a minute and, for likes, about 500 lists a day. LinkTrack checks
one artist at a time, one request a second, and stops at SoundCloud's limits;
an artist then sees "SoundCloud asked LinkTrack to slow down" and can check
again later. With many artists on one server, checks may wait for each other.

If an artist removes LinkTrack from their SoundCloud settings, the box says
the access ended and everything fetched is deleted. Removing both values from
`.env` hides the box; connections stay in the database, unused, until the
artist disconnects or you remove the key from SoundCloud.

## Running your site

The parts below work the same on a server and on your own computer, unless
they say otherwise.

### Admin area

Make your own account the site admin (once). On a server:

```bash
cd ~/LinkTrack
sudo docker compose -f docker-compose.yml -f deploy/docker-compose.server.yml run --rm migrate node dist/admin-grant.cjs you@example.com
```

On your own computer, use the admin command in
[Everyday commands](#everyday-commands-mac-and-windows).

Then turn on two-step sign-in under **Account → Security**, and an
**Admin** link appears in the menu. If you signed up with Google, that page
asks you to create a password first. Nobody can become an admin from the
website itself. To take the role away, add `--revoke` to the same command.

### Email alerts

The server emails you when:

- the nightly backup is missing (none for 30 hours)
- the disk is almost full (90% used)
- emails are not going out
- the website does not answer

You get one email when a problem starts and one when it is over. An update or a
restart causes none. You need two things:

1. the instance mailer ([Account emails](#account-emails))
2. an admin account with a confirmed email address

Then open **Admin → System health** and press **Send me a test alert**. If it is
in spam, mark it as not spam. Alerts are on for every admin; **Turn off** on the
same page stops them for you only.

#### When you get an alert

Open the server's terminal ([step 4](#step-4-connect-and-install)) and run the
command from the email. If that does not help:

- **The nightly backup is missing:** read the last lines of
  `sudo ./scripts/server/backup.sh`. "No space left on device" means the disk is
  full, see below. "Copying it to Google Cloud failed" means the backup is on
  the server but not in the bucket: the red error line above it says why, and
  [Off-site backups](#off-site-backups-google-cloud) has the steps to check.
- **The disk is almost full:** make it bigger in your provider's control panel
  (a bigger disk or a bigger plan; on Google Cloud see
  [Grow the disk](#grow-the-disk)). Or keep fewer backups: set `BACKUP_KEEP_DAYS=2` in `.env`, and the
  next backup removes the older ones. `sudo docker system df` shows what Docker
  holds; `sudo docker builder prune -af` frees all build leftovers at once (the
  next update then builds from scratch). `sudo du -sh /var/log/* | sort -h`
  shows the biggest logs; on Google Cloud see
  [Google's monitoring agent](#googles-monitoring-agent). The alert comes at 90%,
  so the last tenth of the disk is left for the next backup: when one backup
  ([Disk use of backups](#backups)) is bigger than a tenth of the disk, grow
  the disk.
- **Emails are not going out**, or **the website does not answer:** look at the
  logs, see [When something is wrong](#when-something-is-wrong).

#### When the whole server is down (free)

A server that is off cannot send email. The same goes for a stopped database, a
web address or HTTPS certificate that does not work, and a mailbox that refuses
to send. Only something outside the server notices those. LinkTrack does not
include such a service. One free way is [UptimeRobot](https://uptimerobot.com):
its free plan checks an address every 5 minutes (checked 2026-12-20).

1. Make an account there with your email address.
2. Add a monitor of the type **HTTP(s)** for
   `https://your-address/api/health`, and choose email as the alert.

That address says only "ok" or "unavailable". UptimeRobot learns your web address
and your email address, nothing about your artists or their contacts.

### Storage per account

Each account may upload 1 GB of audio and pictures. The track page shows how
much is used, and an upload that would go past it is refused. To change it, set
`STORAGE_LIMIT_MB` in `.env` (for example `2048` for 2 GB, or `0` for no limit),
then run `sudo ./scripts/server/update.sh`. Check the server's free disk space with
`df -h /` before raising it.

### Marked downloads and finding a leak

Each WAV or MP3 that someone downloads from a listening page carries an
inaudible mark of its own, and **Tracks → Find the leak** shows whose copy a
leaked file was. There is nothing to set up: the programs it needs are built
into the web image. The first build after this update therefore takes a few
minutes longer.

- The first download by each person takes a few seconds to a minute, while
  their copy is made. The copy is then kept for a day.
- Those copies use up to 2 GB of disk beside the uploads. They do not count
  toward anyone's storage and are not in the backups. When less than 500 MB of
  disk is free, downloads stop with "try again in a minute", so keep an eye on
  `df -h /`.
- Looking for a mark keeps one processor core busy for a minute or more. The
  server checks one file at a time.

### Personal copy and licence

Without a licence your site is a personal copy: one account and everything in
Basic, with no plans, no Pro or Max extras and no plan grants. **Admin →
Health** has a **Licence** line that says so, and how many accounts the site
has. A site that had several accounts before this version keeps them all and
they keep signing in, but no new account can be made. Nothing is deleted.

A licence is a long line of text that the LinkTrack maintainer signs for one
web address. It goes in `.env` as `LINKTRACK_LICENCE=…` and counts only when
`APP_URL` has the same address. Keep it private, like your other secrets.

#### For linktrack.app: adding its licence (in this order)

The maintainer's private key never goes on the server. On the Mac, once:

1. Make the key pair in a folder outside the repository (skip this if you
   already have one): `pnpm licence:keygen --out <your private folder>`. Keep
   a copy of that folder in a safe place.
2. Sign the site's licence:
   `pnpm licence:sign --key <your private folder>/private-key.pem --licensee linktrack.app --host linktrack.app`.
   It prints the licence: one long line.

Then on the server, **before** you update:

3. Open the settings with `nano ~/LinkTrack/.env` and add these two lines
   (paste the licence whole, on one line):

   ```bash
   LINKTRACK_LICENCE=<the licence from step 2>
   SUPPORT_EMAIL=support@linktrack.app
   ```

   Save with Ctrl+O and Enter, close with Ctrl+X.
4. **Only then** update: `cd ~/LinkTrack && sudo ./scripts/server/update.sh`.
5. Open **Admin → Health**. The **Licence** line should say "Licensed to
   linktrack.app".

If step 3 is missed, nothing is deleted: sign-up closes and paid extras hide
until you add the line and run `sudo ./scripts/server/update.sh` in
`~/LinkTrack` again, and the Licence line says why.

### Giving an artist a plan

Open **Admin → Users**, choose the account, and pick Pro or Max under **Plan**,
with a reason and, if you like, a last day. It counts only while plans are on,
which needs a licence (see above).

Plans are off by default: every account uses `STORAGE_LIMIT_MB`, and a given
plan is saved but changes nothing. To turn them on, set `PLANS_ENABLED=true` in
`.env` and start the app again. Every account is then on Basic (1 GB of uploads)
unless it was given Pro (10 GB) or Max (50 GB; you can change these sizes, see below), and artists see their plan under
**Account → Plan**. Nothing is deleted, but check the free disk space on the
health screen before you give large plans.

### Changing plans and prices

**Admin → Plans** sets what each plan is called, how much storage it gives and
what it costs. Check the preview, then press **Save and use now**: it counts at
once, without a restart. Lowering a limit deletes nothing; accounts over it only
cannot upload more. Prices stay hidden until you tick **Show prices**, and
nothing can be bought until you finish the steps in the next section. While plans are off you can prepare all of this, but
artists and visitors see no difference.

### Selling plans

Artists pay through [Polar](https://polar.sh). Polar is the legal seller: it
takes the card, adds sales tax, sends the invoices and pays you out. LinkTrack
never sees a card. It costs nothing until you sell. Polar then keeps 5% and
50 cents of each payment, and 1.5% more for cards from outside the US (checked
2026-12-20). How to report this income is a question for your accountant.

Try it first on Polar's test site, [sandbox.polar.sh](https://sandbox.polar.sh),
where no money moves. It has its own account and its own key.

1. Make an account at Polar and an organization for your site.
2. In Polar, open **Settings → Access Tokens** and create a token. Choose **No
   expiration** and these permissions: `products:read`, `products:write`,
   `checkouts:write`, `customer_sessions:write`, `customers:read`,
   `subscriptions:read`, `subscriptions:write`, `webhooks:read` and
   `webhooks:write`. Copy it; Polar shows it once.
3. On the server, open the settings with `nano ~/LinkTrack/.env` and add these
   lines. Leave `POLAR_SANDBOX=true` out when the key is from the real site.

   ```
   PLANS_ENABLED=true
   POLAR_ACCESS_TOKEN=the key you copied
   POLAR_SANDBOX=true
   ```

4. Restart the app: `cd ~/LinkTrack && sudo ./scripts/server/update.sh`.
5. In LinkTrack, open **Admin → Plans**, set the prices, tick **Show prices**
   and save.
6. Publish the three legal pages (next section). Your privacy policy must name
   Polar as the payment company.
7. Back in **Admin → Plans**, press **Send plans to Polar** under **Payments**.
   It creates the products and tells Polar where to report payments, so there
   is nothing to copy between the two sites.

Then buy a plan yourself under **Account → Plan**, with a second account. On
the test site, use the card number `4242 4242 4242 4242` with any future date.

To take real money, do steps 2 to 4 again with a key from the real site and
without `POLAR_SANDBOX`, and press **Send plans to Polar** again. LinkTrack then
forgets the purchases made on the test site. In Polar, open **Finance →
Account**, finish the checklist (your identity, a payout account, what you sell,
your website and a support email) and press **Submit for review**. Nobody can
pay before Polar approves the account. Polar looks more closely at marketing
tools, so describe LinkTrack as it is: private listening links for unreleased
music, which artists send one at a time to people they choose.

Good to know:

- After you change a price or the site's address, press **Send plans to Polar**
  again. Nobody can buy until you do. Artists who already pay keep their price.
- Artists change plan, change card and cancel in Polar, through **Manage
  billing** on their plan page. A canceled plan lasts until its paid time ends.
- When a card fails, the plan stays for a few more days while Polar tries again.
- Suspending an account also stops its plan from renewing. If that did not work,
  the account's page in **Admin → Users** says so: cancel it in Polar.
- To stop selling, untick **Show prices**. Plans already paid for go on.

### Legal pages

**Admin → Legal pages** holds the site's terms, privacy policy and refund
policy. Each starts from a template. The templates are not legal advice: read
them, change them, and have a lawyer review them before you take money.

1. Open a page and fill in every part in `[[double brackets]]`.
2. Delete the review note at the top.
3. Press **Publish**. **Save draft** keeps your work without showing it.

Terms and refunds open at `/terms` and `/refunds` once published, and the
sign-in and sign-up pages then link to them. `/privacy` shows LinkTrack's
built-in text until you publish your own. A published page can be replaced at
any time, but not taken down from the admin area.

### When something is wrong

The commands here are for a server. On your own computer, see
[Everyday commands](#everyday-commands-mac-and-windows).

- **People see "Your download is not ready":** the marked copy could not be
  made, and LinkTrack never sends an unmarked one instead. Check free space with
  `df -h /` and look for `marked copy` in the web logs.
- **The address does not open:** check that ports 80 and 443 are open
  ([step 3](#step-3-open-ports-80-and-443)) and the DNS record points at the
  server's IP ([step 2](#step-2-point-your-web-address-at-the-server)).
- **Logs:** `sudo docker compose -f docker-compose.yml -f deploy/docker-compose.server.yml logs --tail 100 web worker caddy`
- **Restart:** `sudo docker compose -f docker-compose.yml -f deploy/docker-compose.server.yml restart`
- **Forgot your password:** `sudo docker compose -f docker-compose.yml -f deploy/docker-compose.server.yml run --rm migrate node dist/auth-reset-password.cjs you@example.com`

## 6. Provider notes

### Google Cloud

#### Create the VM

In the Google Cloud console, open **Compute Engine → VM instances → Create
instance**:

| Setting | Choose |
|---|---|
| Machine type | **e2-small** (2 GB memory) or bigger. e2-micro works but builds slowly. |
| Boot disk | **Ubuntu 24.04 LTS**, 20 GB or more |
| Firewall | tick **Allow HTTP traffic** and **Allow HTTPS traffic** |
| Observability | leave **Ops Agent** unticked ([why](#googles-monitoring-agent)) |

Create it, then note its **External IP**. To keep that IP when the VM
restarts, make it static: **VPC network → IP addresses → Reserve** (or the
three-dot menu next to the address). Then go on with
[step 2](#step-2-point-your-web-address-at-the-server). To open a terminal on
the VM, click **SSH** next to it in the console.

#### Google's monitoring agent

If **Ops Agent** (Observability) was ticked when the VM was created, Google's
agent runs on it. It is not part of LinkTrack and LinkTrack does not need it:
the [email alerts](#email-alerts) already tell you when the backup is missing,
the disk is almost full, emails are not going out or the site does not answer.
On one LinkTrack server it wrote about 400 MB a day to `/var/log/syslog`
(nearly every line came from `otelopscol`, the agent) and kept 686 MB in
`/var/log/google-cloud-ops-agent`.

When you create the VM, leave it unticked. On a VM that has it, and when you do
not use Cloud Monitoring or Cloud Logging, remove it and its logs:

```bash
sudo apt-get remove -y google-cloud-ops-agent
sudo rm -rf /var/log/google-cloud-ops-agent
```

The old `/var/log/syslog` files are rotated away within a week. If you do use
the agent, Google's Ops Agent documentation explains how to limit its logs.

#### Grow the disk

Open **Compute Engine → Disks**, choose the disk, **Edit**, type a larger size
and save. Then restart the VM. A disk can grow but never shrink, and 10 GB more
costs about $1 a month.

### Off-site backups (Google Cloud)

Each night's backup can also go to a Google Cloud Storage bucket, so losing
the VM does not lose your data. The copy is **encrypted on the server** with a
passphrase only you have, so Google, or anyone who gets into the bucket, cannot
read it. Copies are kept 30 days (`BACKUP_GCS_KEEP_DAYS`), then removed.

The backup scripts copy only to Google Cloud Storage, and the steps below
assume the server is a Google Cloud VM, which comes with the `gcloud` tool and
its permission to use the bucket. On another provider, copy
`/var/backups/linktrack` off the server another way.

> **Keep the passphrase in your password manager.** Without it, nobody can open
> the copies, not you and not us. It is in the server's `.env`, which is gone
> with a lost VM.

**1. Open Cloud Shell.** In the Google Cloud console, press the **>_** icon at
the top right. Fill in your VM's name, its zone (the **Zone** column under
**Compute Engine → VM instances**) and a bucket name of your own (lowercase,
unique in all of Google Cloud, for example `yourname-linktrack-backups`):

```bash
VM=linktrack
ZONE=europe-west1-b
BUCKET=yourname-linktrack-backups
```

**2. Create the bucket**, in the VM's region and never public:

```bash
gcloud storage buckets create gs://$BUCKET --location=${ZONE%-*} --uniform-bucket-level-access --public-access-prevention
```

(Or in the console: **Cloud Storage → Buckets → Create**, type the name,
**Region** = the VM's region, keep **Enforce public access prevention**
ticked, **Create**.)

**3. Let the VM use this bucket, and only this one:**

```bash
SA=$(gcloud compute instances describe $VM --zone=$ZONE --format='value(serviceAccounts[0].email)')
echo $SA
gcloud storage buckets add-iam-policy-binding gs://$BUCKET --member=serviceAccount:$SA --role=roles/storage.objectAdmin
```

If `echo $SA` prints nothing, the VM has no service account: use
`SA=$(gcloud iam service-accounts list --filter='displayName:Compute Engine default' --format='value(email)')`
and run the last line, then use step 4 as written.

**4. Allow the VM to write to Cloud Storage.** A VM made with the default
settings may only *read* Cloud Storage, and changing that needs the VM stopped
for a minute or two, so LinkTrack is offline meanwhile. First check that the
VM's IP is static ([Create the VM](#create-the-vm)): an IP that is not static changes when the VM
stops, and your web address stops working until you update its DNS.

```bash
gcloud compute instances stop $VM --zone=$ZONE
gcloud compute instances set-service-account $VM --zone=$ZONE --service-account=$SA --scopes=default,storage-rw
gcloud compute instances start $VM --zone=$ZONE
```

(Or in the console: open the VM, **Stop**, **Edit**, under **Access scopes**
choose **Set access for each API**, set **Storage** to **Read Write**, **Save**,
**Start**.) LinkTrack starts again by itself with the VM.

**5. Turn it on, on the server.** Click **SSH** next to the VM and run, with
your bucket name in the second line:

```bash
cd ~/LinkTrack
sudo apt-get install -y gnupg
sudo sed -i '/^#* *BACKUP_GCS_/d' .env
echo "BACKUP_GCS_BUCKET=yourname-linktrack-backups" | sudo tee -a .env
echo "BACKUP_GCS_PASSPHRASE=$(openssl rand -base64 33)" | sudo tee -a .env >/dev/null
sudo grep '^BACKUP_GCS_PASSPHRASE=' .env
```

The last line shows the passphrase: **save it in your password manager now.**
The `sed` line removes earlier `BACKUP_GCS_` lines, so the steps can be run
again. Never change the passphrase later: copies made before would need the old one.

**6. Try it:**

```bash
sudo ./scripts/server/backup.sh
```

Near the end it says `Uploaded gs://… (… bytes, encrypted)`. In the console,
**Cloud Storage → Buckets → your bucket** now shows a file
`linktrack-backup-<date>.tar.gpg`. From now on every nightly backup does the
same. If you set `BACKUP_GCS_BUCKET` with an older LinkTrack, the bucket also
has folders named by date: those copies are **not encrypted** and are not
removed by themselves, so delete them there.

If a copy fails (for example the VM lost access to the bucket), the backup is
still saved on the server and the backup's last lines say what went wrong.
The backup then does not count as done, so a few hours later you get the
"nightly backup is missing" alert email (see [Email alerts](#email-alerts)).

#### Restoring from Google Cloud

```bash
sudo ./scripts/server/restore.sh --cloud                   # list the copies
sudo ./scripts/server/restore.sh --cloud 2026-12-17T0330Z  # download, decrypt, put back
```

It asks you to type RESTORE, like a normal restore.

**The VM is gone?** Make a new one ([Create the VM](#create-the-vm), then
[section 2](#2-a-linux-server) from step 2), then steps 3 and 4 above
with the new VM's name (the bucket exists already). On the new server, add the
two lines from step 5 to `.env`, but with the passphrase **from your password
manager** instead of a new one:

```bash
cd ~/LinkTrack
echo "BACKUP_GCS_BUCKET=yourname-linktrack-backups" | sudo tee -a .env
echo "BACKUP_GCS_PASSPHRASE=paste-it-here" | sudo tee -a .env >/dev/null
sudo ./scripts/server/restore.sh --cloud
sudo ./scripts/server/restore.sh --cloud <the newest date>
```

When it asks whether to put the backup's `ENCRYPTION_KEY` in `.env`, answer
**yes**: saved mailbox passwords only open with that key. The new server's own
`.env` is kept as `.env.before-restore`.

