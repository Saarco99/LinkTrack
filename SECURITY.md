# Security policy

LinkTrack handles unreleased music, private listening links, mail credentials and personal data about recipients. We take reports seriously.

## Reporting a vulnerability

**Do not open a public issue.** Report privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability**. This creates a private advisory that only the maintainers can see.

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

- **Auth.** Passwords of 12 to 128 characters, optional TOTP two-factor authentication with backup codes, rate limits on sign-in, sign-up and code checks, and secure cookies when `APP_URL` uses https. TOTP secrets and backup codes are encrypted by Better Auth with `AUTH_SECRET`.
- **Closed sign-up.** Only the first account can sign up unless the owner sets `ALLOW_SIGNUP=true`.
- **Logs** redact listening tokens, SoundCloud secret-link tokens, URL query strings, credentials in URLs and email addresses.
- **No third parties.** No analytics or trackers, and no telemetry from LinkTrack. Better Auth telemetry is explicitly disabled.

Designed in, arriving with the features that need them (see `docs/adr/`):

- **Listening links** that are random (at least 128 bits), per recipient, revocable and expirable, stored only as a hash, with the same response for invalid, expired and revoked links.
- **Secrets at rest.** Mail credentials and secret links encrypted with AES-256-GCM using `ENCRYPTION_KEY`, never sent to the browser.

## Rotating keys

- **`AUTH_SECRET`.** Changing it signs everyone out, and it makes existing 2FA secrets unreadable, so users must set up 2FA again. Rotate it only after a suspected leak.
- **`ENCRYPTION_KEY`.** Nothing is encrypted with it yet; the first encrypted fields arrive with mail accounts in the next release. That release will ship a re-encryption command that rotates the key without losing data. Until you have run it, **do not change `ENCRYPTION_KEY`** on an instance with data, and keep a backup of it.
