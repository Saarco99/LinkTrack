# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Project foundation: Next.js App Router with strict TypeScript, Tailwind CSS and shadcn/ui (dark theme, RTL-ready).
- PostgreSQL schema with Drizzle ORM and the first migration: auth tables, workspaces and workspace membership.
- Email and password sign-in with optional TOTP two-factor authentication and backup codes.
- First-user sign-up: the first account owns the workspace, and sign-up then closes unless `ALLOW_SIGNUP=true`.
- Background worker on pg-boss with a scheduled health job, and a `/api/health` endpoint.
- Environment validation that stops the app and worker at start-up when configuration is missing or invalid.
- Structured logging that redacts listening tokens, secret links, query strings, credentials and email addresses.
- Docker Compose setup for self-hosting (Postgres, migrations, web, worker) and a development setup with Mailpit.
- Unit tests (Vitest) and end-to-end tests (Playwright) for sign-up, sign-in and two-factor authentication.
- CI for formatting, lint, typecheck, tests, build, end-to-end tests, Docker images and dependency audit.
- Architecture decisions: ADR-0001 (stack and architecture) and ADR-0002 (tracking approach).
- Phase 1 data model (ADR-0003) and its migration: artist profile, tracks and assets, contacts, opt-outs, mail accounts, campaigns, messages and their state log, listening links, sessions, events, feedback, replies and an audit log. Every table is scoped to a workspace, and the database rejects references across workspaces.
- Encryption at rest: AES-256-GCM with key ids, HKDF sub-keys and blind indexes, plus `pnpm keys:rotate` to re-encrypt stored secrets under a new `ENCRYPTION_KEY` (`ENCRYPTION_KEY_PREVIOUS` keeps the old key readable meanwhile).
- Listening-token helpers: 128-bit tokens, stored only as a SHA-256 hash, compared in constant time.
- Database integration tests (`pnpm test:integration`) on their own throwaway database.
- Artist profile page: artist name, short bio, signature and links (SoundCloud, Instagram, Spotify, Beatport, Bandcamp, website).
- Track library: create, edit and archive tracks with version, credit, status, release date, BPM, key, genre, length, highlight point, artwork link and private notes.
- Private audio links per track: SoundCloud secret links and Dropbox shared links, checked when added, stored encrypted and only ever shown shortened. The first streamable link plays on listening pages; another can take its place.
- Account recovery from the shell: `pnpm auth:reset-password <email>` prints a new random password once, signs the account out everywhere and writes an audit entry. `--disable-two-factor` also turns 2FA off for an owner who lost their authenticator and backup codes.
- Message state machine (ADR-0003 §4): every transition is checked by actor and channel, only the artist can approve, and a message stuck in sending fails as `delivery_unknown` instead of being sent twice.
- Send pacing per mail account: a random gap between messages and a daily cap over a rolling 24 hours.
- Send windows: the earliest allowed moment in the recipient's time zone, correct across daylight saving changes.
- Merge fields for messages (`{{first_name}}`, `{{nickname}}` (the contact's nickname, or their first name), `{{name}}`, `{{artist}}`, `{{track}}`, `{{track_title}}`, `{{track_version}}`, `{{bpm}}`, `{{key}}`, `{{genre}}`, `{{best_moment}}`, `{{signature}}`, `{{listen_link}}`), with template checks for the composer. Saved messages keep `{{listen_link}}` as a placeholder; the real listening link is filled in only at delivery and masked in previews.
- Contact rules: email, SoundCloud, Trackstack, Instagram, country and time zone are normalized to one form each, so de-duplication and opt-outs match however an address was written. A contact needs a name and an email, SoundCloud profile or Trackstack inbox.
- Contact CSV import with a preview before anything is saved: comma, semicolon or tab files up to 1 MB and 5,000 rows, common column names recognised, and each row marked as new, duplicate in the file, already in contacts, or invalid with per-field reasons.
- Contacts screens: a list with search, tag and role filters, create, edit and archive, and deleting a contact together with their personal data in past campaigns (ADR-0003 §7). Opt-outs are kept.
- Campaign wizard: pick one track and a mail account, add contacts (those without an email address, marked do-not-contact or who already had the track are refused with the reason shown), write one message with merge fields and live checks, then review every message exactly as it will be delivered, with the private link masked. Each message can be rewritten for its recipient, and is approved one by one or all at once; approved messages can be cancelled and reopened. Nothing is sent yet.
- Opt-outs: every email will carry an opt-out link and RFC 8058 one-click `List-Unsubscribe` headers, both working even after the listening link expires or is revoked. An opt-out is recorded against every address the contact has and applies on every channel; it survives deleting the contact.
- The campaign wizard refuses contacts who opted out, and an opt-out recorded after a message was written keeps it from approval. The review shows the opt-out footer as it will be delivered.
- Email account settings: pick Gmail, iCloud Mail or Yahoo Mail, paste one app password with step-by-step help, and LinkTrack fills in every server setting (the provider is guessed from the address; Outlook and Hotmail need Microsoft sign-in, which is not built yet). Other providers use the advanced form with SMTP and optional IMAP. Passwords are stored encrypted and never sent back to the browser; a connection test and a test email to your own address check the account.
- Contact lists: group people as “Techno DJs” or “Labels”, create a list by picking people, add and remove members, rename (merging into an existing list) and delete. Lists are the former contact tags, so CSV imports (a `Lists` or `Tags` column) and the campaign picker's filter use them too.
- Campaign presets: save who you send to (a list), the account and the message once, then send any track to them in one click from the track page, which drafts the whole campaign and opens its review. A preset can also draft a campaign automatically for every new track. Presets never send: every message still waits for your approval.
- Recipient listening page at `/l/<token>`: the track with artwork, the artist's links, a short privacy notice and a feedback form, behind a per-recipient link that can expire or be revoked (an invalid, expired or revoked link all show the same page). LinkTrack records first-party opens, plays, how far each person listened and downloads, filters bots and ignores the artist's own visits. Dropbox audio, downloads and artwork are served through LinkTrack so the source link stays hidden; downloads stay off unless allowed and use a link that works for 5 minutes. Listening routes are rate-limited per IP and send a strict nonce-based CSP.
- Audio upload: add a WAV or MP3 (up to 300 MB) to a track by choosing or dropping the file, with upload progress. Every track on the Tracks page and its own page get a waveform player in the style of SoundCloud: click or drag to jump, keyboard control, one track playing at a time. The waveform is drawn from the file in the browser while it uploads. The recipient's listening page plays the uploaded file in the same player, and counts plays and listening depth. Files are stored under `UPLOADS_DIR` (an `uploads` volume in Docker Compose).
- New track from a SoundCloud link: paste a private or public link and LinkTrack fills in the title, version, artist credit, artwork and description from SoundCloud's official oEmbed, shows the cover, and saves the link as the track's stream link. BPM, key, genre and length are not available from SoundCloud and stay manual. The artwork field now shows a preview.
- New look: a retro pixel style on a dark background, with orange, neon purple and green accents. It has a left sidebar, a pixel type face for titles, buttons and labels (body text stays plain to read easily), hand-drawn pixel icons, 8-bit boxes with notched corners, a pixel waveform, and pixel art for empty lists. Motion (an equalizer while a track plays, a blinking cursor, card hover) stops for people who ask their system for less motion. Home now shows counts, quick actions and a setup checklist. The Tracks page shows each track's cover. Every page title has a short green terminal-style line under it. Once an email account is saved, the Email page shows it as a card (connected, not tested yet, or needs attention) with the test buttons, and the form opens only when you choose to change it.
