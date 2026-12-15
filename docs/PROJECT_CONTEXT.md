# LinkTrack — Project Context

Background knowledge that informs design decisions but does not belong in `CLAUDE.md`.
**Last research pass: 2026-12-15.** Platform facts change. When you rely on one, check the linked source and update this file with the date.

---

## 1. Problem and users

Artists promote unreleased music by sending private links to DJs (for support in sets), producers (for collabs and feedback) and labels (for signing). Today this happens in scattered DMs and emails. There is no record of who listened, no structured feedback and no follow-up discipline.

**Primary user: the artist (sender).** Independent producer, usually electronic music. Sends 10–100 personal promos per track. Wants to know: *Did they listen? How far? Will they play it? Did a label reply?*

**Secondary user: the recipient.** Busy DJ or A&R person who gets many promos a day. They need a fast, clean listening page that works on mobile, plays instantly, takes ten seconds to leave feedback, and has no login and no friction.

**Future: small labels and managers** who send for several artists (this is why multi-tenancy is in the data model from day one).

## 2. Existing tools (what we learn from them)

| Tool | What it does | Lesson for LinkTrack |
|---|---|---|
| **Inflyte** | Industry-standard promo platform for labels and agencies. Real-time feedback and analytics, PDF campaign reports, rekordbox integration, anti-piracy monitoring. Campaigns go to opted-in subscribers only. | Feedback plus PDF reports are expected. Opt-in matters. Labels love exportable reports. |
| **DropTrack** | Promo and release management. DJ feedback, templates, campaign reports. Reviewers mention price and friction when giving feedback. | Make feedback very fast. Free and self-hostable is a real advantage. |
| **Trackstack** | Inbox for DJs and labels to receive demos and promos. Artists send to **public inbox links**. Inbox sharing links are a Pro feature. | Trackstack is a destination, not a sending API. Store each contact's public inbox URL. |
| **SoundCloud DMs** | Where many DJs and producers already talk. | Native channel, but no public API for sending. Assisted queue only. |

**LinkTrack's position:** an artist-owned, self-hosted CRM and promo tracker that works with the channels recipients already use, instead of asking them to join yet another platform.

## 3. Channel facts and constraints

### 3.1 SoundCloud
- **No public API for direct messages.** A SoundCloud API forum answer says messaging is not available through the API. The current developer docs show no messaging endpoints. Check the OpenAPI spec before revisiting this: `https://developers.soundcloud.com/docs/api/explorer/api.json`.
- Automating DMs through the website breaks the terms and can get the artist's account banned. **Use the assisted queue only** (copy message → open profile → artist sends → "Mark as sent").
- **Private ("secret") links** (`soundcloud.com/artist/track/s-XXXX`) are how unreleased tracks are shared. The secret token is confidential, so treat it like a password in logs.
- **Widget API** (`https://w.soundcloud.com/player/api.js`): bind `SC.Widget.Events.PLAY`, `PAUSE`, `PLAY_PROGRESS` (gives `relativePosition` 0–1) and `FINISH`. This is how listen depth is measured for SoundCloud-hosted audio.
- ⚠️ **To verify in Phase 1:** that a secret-link track embeds in the widget and fires all events. Also find the exact embed URL format for private tracks (oEmbed `https://soundcloud.com/oembed?url=<secret url>` is the first thing to try).
- The SoundCloud API's own stats don't break plays down per listener, so per-recipient analytics **must** come from LinkTrack's listening page.

### 3.2 Trackstack
- No public send API was found (Dec 2026). The help center mentions a developer platform. Re-check `help.trackstack.app` before Phase 2.
- Recipients share **public inbox links**. The assisted queue opens that link and the artist submits the track there.
- Trackstack has its own feedback and stats. LinkTrack records only "sent" and manual status updates for this channel, unless the artist also includes their LinkTrack listening link.

### 3.3 Email
**Default: SMTP send + IMAP reply detection (works with any provider).**
- Gmail personal: `smtp.gmail.com:587` (STARTTLS) or `465` (TLS), `imap.gmail.com:993`. This needs **2-Step Verification and an App Password**, because plain passwords are no longer accepted.
- Gmail personal sending limit: about **500 recipients per rolling 24 h**. Google Workspace: **2,000/day per user** (500 on trial). Going over returns `550-5.4.5 Daily sending quota exceeded`. **The default LinkTrack cap should be far lower (for example 50/day) and configurable.**
- Pace sends with random gaps (for example 30–90 s). Never put several recipients in To/CC. Send one message per recipient.

**Optional: Gmail API adapter.**
- `gmail.send` is a **sensitive** scope (send only, no reading). Reading replies needs `gmail.readonly` or `gmail.metadata`. Those are **restricted** scopes and need a paid security assessment for public apps.
- ⚠️ An OAuth app left in **"Testing"** status gets refresh tokens that **expire after 7 days**. Self-hosters must create their own Google Cloud OAuth client and set it to **"In production"** (the unverified-app warning is acceptable for personal use, up to 100 users). They must re-connect after publishing, because tokens issued during Testing still expire.
- Using SMTP through OAuth needs the broad `https://mail.google.com/` scope (restricted). Avoid it.
- **Conclusion:** SMTP/IMAP with an app password is the simplest and most portable default. Gmail API is an optional extra.

**Deliverability rules (Gmail/Yahoo sender requirements since Feb 2024):**
- All senders need SPF or DKIM. Bulk senders (about 5,000+/day to Gmail) also need DMARC, **one-click unsubscribe** (`List-Unsubscribe` + `List-Unsubscribe-Post` headers) and a spam rate under 0.3%.
- LinkTrack is far below the bulk threshold, but **adds `List-Unsubscribe` anyway**. It is cheap and protects the sender's reputation.
- When sending from a custom domain, the README must explain SPF, DKIM and DMARC records.
- Personal-looking emails do best: short, plain text or light HTML, one link, **no attachments**, no tracking pixel by default.
- The listening-link domain affects deliverability. Recommend serving LinkTrack from the artist's own domain, not a shared or free subdomain.

**Local testing (checked 2026-12-15).** Mailpit v1.35.1 provides SMTP, POP3 and a web UI/API, but **no IMAP** (`mailpit --help` lists only `--pop3*` options). It covers sending tests. IMAP reply detection (ImapFlow) needs a test server that speaks IMAP, for example GreenMail (`greenmail/standalone`, SMTP + IMAP + POP3). ⚠️ Evaluate in Phase 1 before writing reply-detection tests.

### 3.4 Dropbox
- Shared links (`?dl=0`) open a preview page. For a direct file, use `?raw=1` (inline stream) or `?dl=1` (download).
- Shared links have **bandwidth limits** per plan. A popular promo can exhaust them, so show a warning in the UI. ⚠️ Check Dropbox's current limits before documenting numbers.
- Stream through an HTML5 `<audio>` element and measure listen depth with `timeupdate`, `ended` and `play`.
- Future: self-hosted upload to S3-compatible storage (MinIO for self-hosters) with signed short-lived URLs. This is better for leak control and per-recipient watermarking.

### 3.5 Toolchain facts (checked 2026-12-15)
- **Node.js 26** is the active LTS. Node 25+ **no longer bundles corepack**: install pnpm with `npm install -g pnpm@<version>` (also in the Dockerfile).
- **pnpm 12** blocks dependency install scripts unless `pnpm-workspace.yaml#allowBuilds` decides each one, and by default refuses versions published **less than 24 hours ago** (`minimumReleaseAge`). When a fresh version is refused, pin an older one; do not add a `minimumReleaseAgeExclude` entry without a reason.
- **TypeScript 7** (native compiler) is the latest, but `typescript-eslint` and `eslint-config-next` 16.5 support only `<6.1`. We pin 6.0.x.
- **Next.js 16.5**: `middleware.ts` is now `proxy.ts`. With Cache Components, reading cookies or headers outside `<Suspense>` fails the build, and `next start` does not support `output: "standalone"` (use `node .next/standalone/server.js`). By default `next dev` writes `AGENTS.md` (`agentRules`, `experimental.agentUpgrade`); both are off in `next.config.ts`.
- **Next.js telemetry** is on by default for `next dev` and `next build`. `NEXT_TELEMETRY_DISABLED=1` turns it off and is read from `.env` (checked in `next/dist/telemetry/storage.js`). `.env.example`, the Dockerfile and CI set it.
- **Better Auth 1.7** telemetry is off by default (it turns on only with `telemetry.enabled` or `BETTER_AUTH_TELEMETRY=true`). The auth config sets `telemetry: { enabled: false }` explicitly. TOTP secrets and backup codes are stored encrypted with the auth secret.

### 3.6 Instagram (future)
- DMs through the official API work only for Business/Creator accounts replying to users who messaged first. Cold outreach is not supported. **Assisted queue only** if this channel is added.

## 4. Tracking design (and the traps)

**Source of truth = the per-recipient listening page `/l/{token}`.** Email opens are not reliable:

- **Apple Mail Privacy Protection** pre-loads images, so pixel "opens" are fake for a large share of recipients. **Do not use tracking pixels as a signal** (off by default, and labelled "unreliable" if ever added).
- **Link scanners** (Microsoft Defender Safe Links, Gmail and corporate security gateways) **fetch links before the human does**. A server-side GET must not count as an open.

**Event rules:**
| Event | Counts when |
|---|---|
| `page_view` | Client-side JS beacon fires after the page renders, with the tab visible (Page Visibility API) and the user agent not a known bot or scanner. Server GETs alone never count. |
| `play_start` | First real play event from the player (needs user interaction). |
| `progress_25/50/75` | Player progress crosses the threshold, once per session. |
| `complete` | `FINISH` / `ended`, or ≥ 95% reached. |
| `listen_seconds` | Total of actually-played seconds (skips excluded), sent in batches and on `pagehide` via `navigator.sendBeacon`. |
| `download` | Through `/l/{token}/download` (log, then redirect). |
| `feedback` | Feedback form submitted. |
| `reply` | IMAP/Gmail detects a reply in the thread, or the artist marks it by hand (assisted channels). |

- Remove duplicate events within a session. Keep raw events and compute aggregates per recipient.
- Store a **hashed IP** (salted, rotated) and a coarse user-agent class only. No raw IPs. No fingerprinting.
- The artist's own visits (logged-in session) are never counted.
- The "Last activity" live feed is built from these events (Server-Sent Events or polling, whichever is simpler).

**Feedback form** (works on mobile, no login): rating 1–5 · "Will you play it?" Yes/Maybe/No · preferred version · comment · optional "credit me in the support list" checkbox (consent to be named publicly).

## 5. Outreach best practices (for templates and in-app guidance)

- **Short and personal.** First line is about *them* (a recent set, release or label signing). Then one line about the track, one link, a thank-you.
- **Labels:** private streaming link, no attachments, and respect each label's demo policy (many have a form or a Trackstack inbox; store this as a contact note). Include genre, BPM, a "best moment" timestamp, similar artists and planned release window.
- **DJs:** say whether a download is available, give the extended or club version, BPM and key.
- **One follow-up at most**, after 7–10 days, and only if there was no reply. Never a chain.
- **Timing:** recipient's local weekday morning. Avoid weekends and big festival or conference weeks for labels.
- **Never** mass-CC, send the same track twice to the same person within the cooldown, or keep sending after an opt-out.

## 6. Data model (draft — refine in an ADR before Phase 1)

```
Workspace(id, name, settings)
User(id, email, name, twoFactorEnabled)            # owned by Better Auth (plus session, account, verification, two_factor)
WorkspaceMember(workspaceId, userId, role[owner|admin|member])   # see §10.1 item 3
ArtistProfile(workspaceId, displayName, bio, links{soundcloud, instagram, spotify, beatport, website}, signature)
Track(id, workspaceId, title, version, bpm, key, genre, artworkUrl, status[unreleased|scheduled|released], releaseDate)
TrackAsset(id, trackId, kind[soundcloud_secret|soundcloud_public|dropbox|upload], url(encrypted for secret), isPrimary)
Contact(id, workspaceId, name, alias, role[dj|producer|label|other], email, soundcloudUrl, trackstackInboxUrl, instagram,
        country, timezone, genres[], tier[A|B|C], tags[], notes, preferredChannel, labelDemoPolicy,
        doNotContact, optedOutAt, lastContactedAt)
ChannelAccount(id, workspaceId, type[smtp_imap|gmail_api], fromName, fromEmail, credentials(encrypted), dailyCap, paceMinSec, paceMaxSec)
Template(id, workspaceId, name, channel, subject, body, version)
Campaign(id, workspaceId, trackId, name, status, scheduledAt, defaults{expiryDays, allowDownload})
CampaignRecipient(id, campaignId, contactId, channel, listenLinkId)
Message(id, campaignRecipientId, subject, body, renderedBody, state, approvedAt, sentAt, error, providerMessageId, threadId, idempotencyKey)
ListenLink(id, campaignRecipientId, tokenHash, expiresAt, revokedAt, allowDownload)
ListenEvent(id, listenLinkId, type, value, sessionId, uaClass, ipHash, createdAt)
Feedback(id, listenLinkId, rating, willPlay, preferredVersion, comment, publicCredit, createdAt)
Reply(id, messageId, receivedAt, snippet, source[imap|gmail|manual])
AuditLog(id, workspaceId, actor, action, entity, entityId, meta, createdAt)
```
Store only a **hash** of the listening token, as with password-reset tokens. The plain token exists only in the sent message.

## 7. Privacy and compliance

- **GDPR:** contacts are business contacts processed under *legitimate interest*. Provide per-contact **export and delete**, honour opt-outs on every channel, and keep data to the minimum. The listening page shows a one-line notice ("This page records listening activity so the artist can see your feedback") linking to a privacy page the instance owner can edit.
- **CAN-SPAM / similar:** an accurate From, a working unsubscribe, and a physical address field in settings (optional, included in the footer when set).
- **Self-hosters are the data controller.** The README must say so. LinkTrack (the project) receives no data. **No telemetry** unless it is opt-in and documented.
- Retention setting: delete raw `ListenEvent`s after N months and keep the aggregates.

## 8. Roadmap and acceptance criteria

**Phase 0 — Foundation**
Repo hygiene files (CLAUDE.md §9), Next.js + TS + Tailwind + shadcn scaffold, Drizzle + Postgres, Better Auth with 2FA, pg-boss worker, Docker Compose (+ Mailpit for dev), CI (lint, typecheck, test, build), env validation, logger with redaction, i18n setup, ADR-0001 (stack).
✅ *`docker compose up` gives a working login. CI is green on a PR.*

**Phase 1 — MVP (email end-to-end)**
Artist profile · tracks and assets · contacts (CRUD, CSV import, tags, dedupe) · SMTP/IMAP channel account with a test-connection button · campaign wizard (track → recipients → compose with merge fields → preview every message → approve) · paced, idempotent sending · listening page (SoundCloud widget + Dropbox audio) with tracking and feedback · reply detection · campaign funnel dashboard · contact timeline · opt-out.
✅ *E2E: create track → campaign → approve → email arrives in Mailpit → open link → play → feedback → dashboard shows each step. Opted-out contact cannot be selected.*

**Phase 2 — Channels and productivity**
SoundCloud and Trackstack assisted queues (keyboard-driven) · AI draft openers (optional) · follow-up suggestions (drafts) · scheduling in recipient timezone · templates library · per-track support list · CSV export and PDF campaign report · live activity feed and notifications.

**Phase 3 — Protection and scale**
Self-hosted audio upload (S3/MinIO) with signed URLs · optional per-recipient audio watermark · Gmail API adapter · multi-user workspaces (label mode) · Instagram assisted channel · advanced analytics (channel and template performance).

## 9. Environment variables

In use (Phase 0; the source of truth is `src/lib/env.ts` and `.env.example`):

```
DATABASE_URL=                 # required
APP_URL=                      # required, public base URL (used in listening links)
AUTH_SECRET=                  # required, ≥ 32 chars
ENCRYPTION_KEY=               # required, 32-byte base64; encrypts channel credentials and secret links
ALLOW_SIGNUP=false            # optional; see §10.1 item 4
LOG_LEVEL=info                # optional
POSTGRES_PASSWORD=            # docker-compose.yml only (POSTGRES_USER, POSTGRES_DB, WEB_PORT optional)
DEV_POSTGRES_PORT=            # docker-compose.dev.yml only
```

Planned (added with the feature that reads them):

```
ANTHROPIC_API_KEY=            # optional; enables AI drafts
GOOGLE_CLIENT_ID= / GOOGLE_CLIENT_SECRET=   # optional; Gmail API adapter (Phase 3)
S3_ENDPOINT= / S3_BUCKET= / S3_ACCESS_KEY= / S3_SECRET_KEY=   # optional; uploads (Phase 3)
DEFAULT_DAILY_SEND_CAP=50     # optional (Phase 1)
```
Per-account SMTP/IMAP credentials live **in the database, encrypted**, not in env, so artists can connect accounts from the UI.

## 10. Decisions (the maintainer decides; Claude asks)

### 10.1 Decided (2026-12-15, before Phase 0)

1. **License: AGPL-3.0-only.** Copyright line: "LinkTrack contributors". It keeps hosted forks open, which suits a self-hosted SaaS-style tool.
2. **Name:** "LinkTrack" / `linktrack` is the working name for packages and images. The name check (below) is still open.
3. **Hosting:** self-hosted first. Users join workspaces through a `workspace_member` table (user, workspace, role) instead of a `workspaceId` column on the user, so label mode needs no migration of the auth tables. See ADR-0001.
4. **Sign-up:** the first user to sign up creates the workspace and becomes its owner. After that, sign-up is closed unless `ALLOW_SIGNUP=true`, in which case each new user gets their own workspace. Invites come with label mode (Phase 3).
5. **UI languages:** English only in Phase 0 and Phase 1. The layout is RTL-ready (logical CSS properties, `dir` derived from the locale). Hebrew is planned for Phase 2.
6. **Audio hosting:** links only (SoundCloud secret links and Dropbox) in Phase 1. First-party upload stays in Phase 3.

### 10.2 Still open

1. **Name check.** "LinkTrack" is a generic term and other products use similar names. Check GitHub, npm and domains, and trademarks in key markets, before public launch.
2. **Code of Conduct contact.** `CODE_OF_CONDUCT.md` needs a contact method for reports before public launch.

## 11. Glossary

- **Promo:** an unreleased track sent to DJs or press before release.
- **Demo:** an unsigned track sent to a label for consideration.
- **Support / support list:** DJs who play or say they will play the track. Used in label pitches and press.
- **Secret link:** SoundCloud private-track URL containing an `s-` token.
- **Assisted queue:** a UI flow where LinkTrack prepares each message and the human sends it on the external platform.
- **A&R:** label staff who find and sign music.

## 12. Sources (checked 2026-12-15)

- SoundCloud Direct Messages: https://help.soundcloud.com/hc/en-us/articles/10643669361435
- SoundCloud API group (messaging not in API): https://groups.google.com/g/soundcloudapi/c/uBY5G-hityg
- SoundCloud developer docs: https://developers.soundcloud.com/docs/api
- SoundCloud Widget API: https://developers.soundcloud.com/docs/api/html5-widget
- Trackstack: https://trackstack.app/ · Inbox: https://trackstack.app/products/inbox · Help: https://help.trackstack.app/llms-full.txt
- Inflyte: https://inflyteapp.com/ · FAQ: https://inflyteapp.com/faq · Promo engine: https://plus.inflyteapp.com/the-feedback-loop-that-actually-works-inside-inflytes-promo-engine/
- DropTrack: https://droptrack.freshdesk.com/support/solutions/articles/9000029462-how-does-droptrack-work- · Reviews: https://www.g2.com/products/droptrack/reviews
- Gmail API scopes: https://developers.google.com/workspace/gmail/api/auth/scopes
- Google OAuth FAQ (Testing status, 7-day expiry, SMTP scope): https://support.google.com/cloud/answer/13463817
- Restricted scope verification: https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification
- Gmail sending limits (Workspace): https://knowledge.workspace.google.com/admin/gmail/gmail-sending-limits-in-google-workspace?hl=en
- Gmail SMTP settings and limits: https://developer.nylas.com/docs/cookbook/email/gmail-smtp-settings/ · https://nodemailer.com/usage/using-gmail
