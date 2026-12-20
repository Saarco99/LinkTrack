# Security policy

LinkTrack handles unreleased music, private listening links, mail credentials and personal data about recipients. We take reports seriously.

## Reporting a vulnerability

**Do not open a public issue.** Once the repository is published, report privately through its **Security** tab using **Report a vulnerability**. This creates a private advisory that only the maintainers can see. A private reporting contact for the pre-publication period still needs to be chosen; see [`docs/OPEN_QUESTIONS.md`](docs/OPEN_QUESTIONS.md).

Please include:

- what an attacker can do, and what they need (an account, a listening link, network access),
- steps to reproduce, or a proof of concept,
- the version or commit you tested.

Do not include real listening links, recipient data or audio in the report.

We aim to acknowledge a report within 5 working days and to agree on a fix and disclosure timeline with you. We credit reporters in the release notes unless you prefer otherwise.

## Supported versions

LinkTrack is pre-1.0. Only the latest release on `main` receives security fixes.

## Scope

In scope: this repository, its Docker images and the default configuration. Out of scope: vulnerabilities in a self-hoster's own infrastructure (reverse proxy, mail provider, host OS), and social engineering.

## How LinkTrack protects data

In place today:

- **Auth.** Passwords of 12 to 128 characters, optional TOTP two-factor authentication with backup codes, and secure cookies when `APP_URL` uses https. TOTP secrets and backup codes are encrypted by Better Auth with `AUTH_SECRET`.
- **Auth rate limits** per client address, kept in Postgres (the `rate_limit` table), so they survive restarts and hold across several web processes: sign-in 5 a minute, sign-up 5 per 10 minutes, confirmation emails and reset requests 3 per 5 minutes each, setting a new password 5 per 5 minutes, two-factor codes 5 a minute, everything else under `/api/auth` 100 a minute (`src/server/auth/rate-limits.ts`). The client address is the `X-Forwarded-For` header, as for listening pages: without a reverse proxy that replaces it, a client can invent a fresh address per request. Account emails are also capped per recipient: at most 5 an hour to one address, whatever client asks (`account_email_limit`, which stores a keyed hash of the address, never the address itself).
- **Closed sign-up.** Only the first account can sign up unless the owner sets `ALLOW_SIGNUP=true`.
- **Throwaway addresses.** While plans are on, sign-up refuses addresses at known throwaway domains. The list is part of the app, so no address leaves the server to be checked.
- **Address confirmation.** With the instance mailer set (`SYSTEM_SMTP_*`), a new account gets no session until it opens the confirmation link (valid one hour). The link only confirms the address: the artist then signs in, with the second factor when two-factor authentication is on. Sign-up answers the same for an address that already has an account, and emails that address's owner instead (only while sign-up is open: on a closed instance nobody can sign up, so no email goes out), so the form does not reveal who has an account. Account emails are sent without being awaited, so response times do not reveal it either.
- **Password reset by email**, only with the instance mailer: a reset request answers the same for every address, the emailed link is valid 30 minutes and works once, setting the new password signs out every session, and two-factor authentication stays on. The reset page sends no `Referer`, and its link carries the token only in the URL, never in logs. The `verification` table holds only a SHA-256 hash of the reset token (and of two-factor challenge ids), with Better Auth's `verification.storeIdentifier: "hashed"`, so a copy of the database does not give working reset links. Tokens issued before that setting stay stored in plain text until they are used or expire (at most 30 minutes).
- **Account recovery from the shell.** Without the instance mailer, or for a lost mailbox: `pnpm auth:reset-password <email>` (Docker: `docker compose run --rm migrate node dist/auth-reset-password.cjs <email>`) sets a random 192-bit password, prints it once to the terminal and never logs it, signs out every session, and writes an audit entry in each of the user's workspaces. `--disable-two-factor` also removes the user's TOTP secret and backup codes. Shell or Docker access to the server therefore means control of every account: restrict it accordingly.
- **Logs** redact listening and report tokens, SoundCloud secret-link tokens, URL query strings, credentials in URLs and email addresses.
- **No third parties.** No analytics or trackers, and no telemetry from LinkTrack. Better Auth telemetry is explicitly disabled.
- **Encryption at rest.** AES-256-GCM with a key id on every value, sub-keys derived per purpose with HKDF, blind indexes for values that must be matched, and a re-encryption command for key rotation (below). Secret links, opt-outs and artist mail credentials are encrypted.
- **Opt-outs.** Stored per identifier (email, SoundCloud, Trackstack, Instagram), encrypted and matched through a blind index, kept when a contact is erased, and checked on every channel. The opt-out page and the one-click unsubscribe URL keep working after a listening link expires or is revoked, give every token the same answer, and never opt out on a plain GET, which link scanners send.
- **Workspace isolation in the database.** Every table carries `workspace_id`, and references between tables include it, so a row can never point at another workspace's data.
- **Listening links** (`/l/<token>`) are random (128 bits), per recipient, revocable and expirable, and stored only as a SHA-256 hash. Invalid, unknown, expired and revoked links get the same page, and the side routes (beacon, audio, download, artwork) answer the same way for all of them.
  - **Strict CSP** on every listening route: a fresh nonce per request, `'strict-dynamic'`, no inline scripts or styles without the nonce, and only the SoundCloud widget (`https://w.soundcloud.com`) as an outside origin, for scripts and frames. Audio, artwork and downloads come from LinkTrack's own origin, so no audio host is allowed. Listening pages are always rendered per request (no prerendered shell), because a prerendered shell cannot carry the nonce. Pages also send `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex`.
  - **Rate limits** per IP address and minute: 60 page loads, 20 form posts, 120 beacons and 600 audio, artwork and download requests. The counters live in the web process's memory, so they reset on restart and are not shared between several web processes. The client address is the last `X-Forwarded-For` hop: run LinkTrack behind a reverse proxy that sets that header (as recommended in the README). Without one, a client can send its own header and get a fresh budget for each value it invents.
  - **Tracking is first-party.** Listens are counted from beacons sent by the page itself, never from the page load, so link scanners and known bots do not count. IP addresses are never stored: only an HMAC of the address under a key that changes every day, and a coarse device class. The artist's own visits are not counted.
  - **Audio stays private.** The stored Dropbox link is decrypted on the server and streamed through `/l/<token>/audio`; the browser never sees it. Downloads are off by default. When allowed, `/l/<token>/download` records the event and redirects to a signed URL that works for 5 minutes. Artwork is fetched by the server (https, public hosts only, images up to 5 MB, no SVG) and served from LinkTrack's own origin.
- **Shared report links** (`/r/<token>`) are random (128 bits), revocable, optionally expiring, and stored only as a SHA-256 hash, so the artist sees each link once. Invalid, unknown, expired and revoked links get the same page. The CSP allows no outside origin, frame or form, the page is not indexed, and requests count against the listening pages' per-IP page limit. The report holds counts, plus names, quotes and links only from people who agreed to be credited and have not opted out; never email addresses or listening links. A play's link is refused when it is a SoundCloud secret or short link, a Dropbox link or a listening page, so a report cannot give private audio away. Where a play took place (the show, mix or chart name) is the artist's own text and is always shown.
- **Uploaded audio.** WAV and MP3 files are checked by their first bytes (not their name), stored under a random key in `UPLOADS_DIR` (the `uploads` volume in Docker), and served only to a signed-in member of the workspace (`/api/tracks/<id>/audio`) or through an open listening link, with `Cache-Control: no-store`. Uploads must come from LinkTrack's own pages (`Origin` must match `APP_URL`). Files are not encrypted at rest: protect the server's disk and backups as you would the database.
- **Marked downloads.** audiowmark and LAME run as separate programs without a shell, with a time limit, a low priority and an environment that holds none of LinkTrack's secrets. A workspace's marking key is stored encrypted; while a program runs it sits in a file only LinkTrack's user can read, never in an argument or a log. They read files that people supply: a Dropbox file an artist linked (up to 1 GB) and a file dropped on the Find the leak page (300 MB, checked by its first bytes, 10 an hour and one at a time per workspace). A mark counts only when it is stored for the same workspace, so a check tells nobody about another artist's recipients. Marked copies are in `UPLOADS_DIR/.marked`, unencrypted like the uploads, for a day after their last use; checked files are deleted as soon as the check ends.
- **Profile pictures.** The artist's browser crops and re-encodes the photo; the server does not trust that step. It accepts only a WebP or JPEG (checked by its bytes, never its name) of exactly 512 × 512 pixels and up to 1 MB, refuses animations, and drops EXIF, XMP, ICC and comment data and anything after the image before writing it under a random key in `UPLOADS_DIR`. It is served at `/artist-picture/<id>`, where the id is 128 random bits, new with every upload, so the address reveals neither the workspace nor the file. Anyone with the address can see the picture (recipients see it on listening pages without signing in). Responses carry `X-Content-Type-Options: nosniff`, `Cross-Origin-Resource-Policy: same-origin` and a sandboxing CSP, and unknown, malformed and removed ids get the same 404.
- **Payments** (off without `POLAR_ACCESS_TOKEN`). Cards are typed on the payment company's page and never reach LinkTrack. A plan changes only through a message whose HMAC signature and age (5 minutes) check out, or an answer LinkTrack asked for itself; each message counts once, and an older one never replaces a newer one. The message route takes at most 256 KB and 600 requests a minute per IP address. The signing secret is stored encrypted and is part of key rotation. Only the owner of a workspace can buy or manage its plan, and only a site admin can send prices.
- **Secrets never sent to the browser.** Mail credentials and secret links are decrypted on the server only.

## Rotating keys

- **`AUTH_SECRET`.** Changing it signs everyone out, and it makes existing 2FA secrets unreadable, so users must set up 2FA again. Rotate it only after a suspected leak.
- **`ENCRYPTION_KEY`.** Never just replace it: data encrypted with a key you no longer have cannot be recovered. Rotate it like this:
  1. Back up the database and `.env`.
  2. Generate a new key with `openssl rand -base64 32`.
  3. In `.env`, set `ENCRYPTION_KEY_PREVIOUS` to the old key and `ENCRYPTION_KEY` to the new one, then restart (`docker compose up -d`). New data now uses the new key, and old data stays readable.
  4. Re-encrypt everything: `docker compose run --rm migrate node dist/keys-rotate.cjs` (from source: `pnpm keys:rotate`), with `-f docker-compose.yml -f deploy/docker-compose.server.yml` after `docker compose` on a public server. It prints a summary, writes an audit entry per workspace, and is safe to run again.
  5. When it reports `"failed":0`, remove `ENCRYPTION_KEY_PREVIOUS` and restart.

  If it reports `unknown_key`, some values were written with a key that is not configured: add that key to `ENCRYPTION_KEY_PREVIOUS` (comma-separated) and run it again. `malformed` or `authentication_failed` means the stored value is damaged; restore it from a backup.
