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
- **Spike results (2026-12-15, `scripts/spikes/soundcloud-widget.mjs`, headless Chromium):**
  - **oEmbed accepts a secret share URL** and returns a widget iframe whose src carries the token as a separate parameter: `https://w.soundcloud.com/player/?url=https%3A%2F%2Fapi.soundcloud.com%2Ftracks%2F<id>&secret_token=s-XXXX&…`. The developer docs do not document this format. For a public track, oEmbed ignores an invalid token (200). A non-existent track returns 404.
  - **Events fire as documented, with real playback after a click on the widget's play button** (`button.playButton` inside the iframe): `READY`, `PLAY`, `PLAY_PROGRESS`, `SEEK`, `PAUSE`, `FINISH`. One `seekTo` produced 3 `SEEK` events plus a `PAUSE`/`PLAY` pair.
  - **`PLAY_PROGRESS` fires about every 19 ms** (721 events in about 14 s). The listening page must aggregate client-side and send batches, never one request per event.
  - **The payload differs from the docs:** keys are `currentPosition` (ms), `loadedProgress` (docs say `loadProgress`), `relativePosition` (0–1) and an undocumented `soundId`. `getDuration` returns ms. `relativePosition` reached 0.99998, not 1.0, before `FINISH`.
  - **Consequence:** the secret token is visible in the listening page source, and one SoundCloud secret link serves every recipient. Revoking a LinkTrack link cannot stop someone who copied the SoundCloud secret URL. The only SoundCloud-side remedy is "reset secret link", which breaks it for everyone.
  - **The listening page (2026-12-15)** builds this src from the stored track id and secret token with `auto_play=false` and comments, reposts and related tracks hidden. The widget is a SoundCloud page, so SoundCloud sees the recipient's IP address and its own cookies. The default privacy notice says that SoundCloud's player is covered by SoundCloud's policy.
  - ⚠️ **Still to verify with a real private track:** that the widget plays a private (not public) track with its correct `secret_token`, and what oEmbed returns for a private track with a wrong token. Run the spike script with a throwaway secret link.
- **oEmbed fields (checked 2026-12-15 against a public track):** `title` reads "<track title> by <uploader>", plus `author_name`, `author_url`, `description` and `thumbnail_url` (the 500×500 artwork on `i1.sndcdn.com`). There is no BPM, key, genre, length or release date. The new-track form fills in what oEmbed has and leaves the rest to the artist; the track page HTML has more data, but scraping it is off-limits (CLAUDE.md §2.2).
- **oEmbed on a profile URL (checked 2026-12-16 against a public profile, `soundcloud.com/soundcloud`):** returns 200 with `title` and `author_name` both set to the display name, `author_url` (the canonical profile URL), `description` (the profile bio) and `thumbnail_url` (the profile picture, `https://i1.sndcdn.com/avatars-…-t500x500.jpg`). The widget iframe src carries `url=https://api.soundcloud.com/users/<id>`, which tells a profile from a track (`/tracks/`) or playlist (`/playlists/`). A profile that does not exist returns 404. Accounts without an uploaded picture are expected to get SoundCloud's default avatar under `/images/default_avatar…`; LinkTrack treats that as no picture.
  - **Missing pictures (2026-12-18):** the worker looks up active contacts that have a profile link and no picture, such as imported ones: one request a second, at most 30 a minute across the instance, stopping after three failures in a row. It sends SoundCloud only the public profile link. A profile that answers is not asked again until the contact is saved again (`contact.soundcloud_avatar_checked_at`).
  - **Contact profile lookup (2026-12-16)** uses this to show the person's SoundCloud name and picture when the artist adds or edits a contact. Only the profile URL goes to SoundCloud, from the server, when the artist leaves the field or presses "Check". LinkTrack stores only the picture URL (100×100 "large" size, https on `sndcdn.com`, checked by the database), not the bio or the display name; the name only fills an empty name field. The browser loads the picture from `sndcdn.com` on the artist's own pages, never on listening pages.
- **Official API re-checked (2026-12-20, OpenAPI explorer):** still no endpoint that sends or reads messages, so sending stays in the assisted queue. It does offer a signed-in artist's own tracks with their comments, favoriters and reposters, the followers and followings of a user, `/me/activities` and uploads. That could show which contacts liked, reposted or commented on a track, or follow the artist; it never shows who played a private link. It needs a registered app, and the docs recommend requesting the key with an Artist Pro account. Not built: the maintainer decides.
- The SoundCloud API's own stats don't break plays down per listener, so per-recipient analytics **must** come from LinkTrack's listening page.

### 3.2 Trackstack
- No public send API was found (re-checked 2026-12-20). The help center is now at `www.trackstack.app/help`; `help.trackstack.app` no longer exists.
- **Terms (read 2026-12-20):** automated use needs Trackstack's written consent, and there is no sign-in for third-party apps. "Custom integrations" are listed only in the Enterprise plan. Automatic sending or reading results back is therefore off the table unless Trackstack gives written permission.
- Recipients share **public inbox links**. The assisted queue opens that link and the artist submits the track there.
- Trackstack has its own feedback and stats. LinkTrack records only "sent" and manual status updates for this channel, unless the artist also includes their LinkTrack listening link.

### 3.3 Email
**Default: SMTP send + IMAP reply detection (works with any provider).**
- Gmail personal: `smtp.gmail.com:587` (STARTTLS) or `465` (TLS), `imap.gmail.com:993`. This needs **2-Step Verification and an App Password**, because plain passwords are no longer accepted.
- Gmail personal sending limit: about **500 recipients per rolling 24 h**. Google Workspace: **2,000/day per user** (500 on trial). Going over returns `550-5.4.5 Daily sending quota exceeded`. **The default LinkTrack cap should be far lower (for example 50/day) and configurable.**
- Pace sends with random gaps (for example 30–90 s). Never put several recipients in To/CC. Send one message per recipient.

**Guided setup presets (checked 2026-12-15 against each provider's help pages):**
- Gmail: `smtp.gmail.com:465` (TLS), `imap.gmail.com:993`. Needs 2-Step Verification and an app password from myaccount.google.com/apppasswords (16 letters, shown in groups of four; the spaces are not part of it).
- iCloud Mail: `smtp.mail.me.com:587` (STARTTLS), `imap.mail.me.com:993`. Username is the full address; needs an app-specific password from the Apple Account page (Sign-In and Security). Source: support.apple.com/102525.
- Yahoo Mail: `smtp.mail.yahoo.com:465` (TLS), `imap.mail.yahoo.com:993`. Needs an app password (Account Security → External connections → "Create app password" → "Generate password"; button names re-checked 2026-12-20). Not every account offers it. Sources: help.yahoo.com/kb/SLN3697.html, help.yahoo.com/kb/SLN15241.html.
- **When app passwords stop working (checked 2026-12-20):** changing the Google or Apple password revokes all of them; changing the Yahoo password does not. Google offers none without 2-Step Verification, with security keys only, with Advanced Protection, or on some work and school accounts. Sources: support.google.com/accounts/answer/185833, support.apple.com/102654.
- The help page `/guide/email` (inside the app `/help/email`) explains all this to artists. Keep it in step with this section.
- Outlook.com / Hotmail: Microsoft turned off password and app-password sign-in for other apps on 2024-09-16; only OAuth 2.0 works. Microsoft 365 work accounts are also moving to OAuth-only SMTP. So Outlook needs "Sign in with Microsoft".

**Optional: Gmail API adapter.**
- `gmail.send` is a **sensitive** scope (send only, no reading). Reading replies needs `gmail.readonly` or `gmail.metadata`. Those are **restricted** scopes and need a paid security assessment for public apps.
- ⚠️ An OAuth app left in **"Testing"** status gets refresh tokens that **expire after 7 days**. Self-hosters must create their own Google Cloud OAuth client and set it to **"In production"** (the unverified-app warning is acceptable for personal use, up to 100 users). They must re-connect after publishing, because tokens issued during Testing still expire.
- Using SMTP through OAuth needs the broad `https://mail.google.com/` scope (restricted). Avoid it.
- **What "Connect Gmail" with `gmail.send` alone gives up (2026-12-20):** Google verifies the app without a paid assessment, but LinkTrack could not read the inbox, so replies and bounces would not be detected unless the artist also adds an app password. The sending limit is the same as with SMTP.
- **Conclusion:** SMTP/IMAP with an app password is the simplest and most portable default. Gmail API is an optional extra.

**Deliverability rules (Gmail/Yahoo sender requirements since Feb 2024; re-checked 2026-12-15 against Google's sender guidelines and FAQ, Yahoo's sender best practices and RFC 8058):**
- **All senders:** SPF or DKIM, valid forward and reverse DNS, RFC 5322 format, and a user-reported spam rate under 0.3% (Gmail's best practice is under 0.1%). Gmail also asks for TLS.
- **Bulk senders:** Gmail counts "close to 5,000 messages or more to personal Gmail accounts within a 24-hour period", and a sender that reaches it once stays a bulk sender permanently. Yahoo publishes no threshold. Bulk senders also need SPF **and** DKIM, DMARC (`p=none` is enough) aligned with the From domain, and **one-click unsubscribe** on marketing and subscribed messages. Transactional messages are excluded.
- **One-click means RFC 8058:** `List-Unsubscribe: <https://…>` with one HTTPS URI, plus `List-Unsubscribe-Post: List-Unsubscribe=One-Click`. Gmail says mailto and body links alone do not meet the requirement. Yahoo "highly recommends" the POST method, accepts mailto, and also wants a visible unsubscribe link in the body.
- **Honouring time:** Yahoo requires unsubscribes within 2 days. Gmail recommends 48 hours, and its FAQ lists "not honored within 48 hours" among the requirement failures.
- **Enforcement:** Gmail started in February 2024 and has been "ramping up" since November 2025, with temporary and permanent rejections of non-compliant mail.
- **RFC 8058 details that shape LinkTrack:** the URI SHOULD contain a hard-to-forge part (the listening token), the POST arrives without cookies or other context, the server MUST NOT answer the POST with a redirect, and both headers MUST be covered by a valid DKIM signature, otherwise the receiver should not offer one-click. Mail providers sign DKIM on the artist's behalf; most sign every header, but a self-managed DKIM setup must include these two.
- **What LinkTrack does (decision 2026-12-16):** personal-volume sending is far below the bulk threshold, so the RFC 8058 one-click headers are now **off by default per email account**; an artist can turn them on in Email settings. The visible opt-out link is always included in the plain-text footer, whose wording is editable but must retain exactly one per-recipient link. The footer also adds the workspace mailing address when set. Opt-outs are recorded at once, on every channel, and keep working after the listening link expires or is revoked. When enabled, the one-click POST header is added only when `APP_URL` uses HTTPS; local HTTP testing may show only `List-Unsubscribe`. Test emails show the saved footer wording and header choice, but deliberately do not include campaign-only headers or a live recipient link.
- **Opt-out line can be turned off (maintainer decision, 2026-12-18):** an artist who sends one-to-one promos may turn the opt-out line off in Email settings (`workspace.opt_out_line_enabled`, on by default; the wording is kept for turning it back on). The setting applies to every channel's messages. The listening page's own opt-out link always stays, so recipients can still opt out, and opt-outs and "do not contact" are still enforced everywhere. The setting warns that in many countries promo emails must offer an opt-out, and that following those rules is the artist's responsibility. A postal address, when set, is still added.
- **Message composer (2026-12-18):** messages are stored with `{{field}}` codes, but artists only see named tags. The composer's preview and the review step share `src/server/domain/message-preview.ts`, which calls the functions that write and deliver the real message, so a preview differs from the delivered text only in the masked token. Names are sent to the browser for it; addresses and tokens are not.
- **Inbox check (2026-12-16):** the composer and review use a local checklist of known signals; Gmail and other providers keep their exact placement rules private. It is not a score or a guarantee. Custom sender-domain DNS checks use Node's built-in TXT resolver for SPF, DMARC and common DKIM selectors; a missing common selector is not proof that no DKIM record exists.
- **Daily digest (2026-12-16):** artists explicitly opt in from Email settings; it is off by default. When the instance mailer is configured, the worker sends one plain-text digest around 09:00 UTC with the previous UTC day's (midnight to midnight UTC, whatever the workspace's timezone) first-party opens (listening links opened, each link once), plays (sessions that started playing), new feedback (by when it was first given, not edited) and replies. It includes aggregate counts only, no contact-level names or addresses, listening links or third-party tracking. Without the instance mailer, no digest job is registered. Each digest is claimed in `digest_delivery` (one row per workspace, owner and UTC day) before it goes out, so a retried, expired or overlapping job never sends it twice. A transient SMTP failure releases the claim and fails the job, which pg-boss retries up to three times with backoff on the same day; a permanent refusal, or a send that may have arrived, is not retried (2026-12-16).
- **Optional test-placement detection:** not implemented. The current IMAP flow does not retrieve Gmail's `X-GM-LABELS`, and Promotions placement is not reliably exposed as an IMAP label. Do not infer a tab from an absent label.
- When sending from a custom domain, the README must explain SPF, DKIM and DMARC records.
- Personal-looking emails do best: short, plain text or light HTML, one link, **no attachments**, no tracking pixel by default.
- The listening-link domain affects deliverability. Recommend serving LinkTrack from the artist's own domain, not a shared or free subdomain.

**Local testing (checked 2026-12-15).** Mailpit v1.35.1 provides SMTP, POP3 and a web UI/API, but **no IMAP** (`mailpit --help` lists only `--pop3*` options). It covers sending tests. IMAP reply detection (ImapFlow) needs a test server that speaks IMAP.

**GreenMail spike (2026-12-15).** `greenmail/standalone` v2.1.18 (Apache-2.0, Java, image about 436 MB) runs SMTP 3025, IMAP 3143, POP3 3110 (plus TLS variants) and a REST API on 8080 (`/api/service/readiness`, purge endpoints). Users are preset with `-Dgreenmail.users=name:password@domain` and `-Dgreenmail.users.login=email`. Its plain ports offer STARTTLS with a self-signed certificate, so test clients must use `ignoreTLS` (Nodemailer) / `doSTARTTLS: false` (ImapFlow). Production adapters keep certificate checks on. Simulated flow with Nodemailer 10.6 and ImapFlow 2.12: the artist sends a promo with our own `Message-ID` and `List-Unsubscribe` headers, the recipient replies with `In-Reply-To`/`References`, and the artist's INBOX finds the reply both by server-side `HEADER In-Reply-To` search and by fetching headers after the last UID and matching in the app. An unrelated mail did not match. Capabilities: `IDLE`, `UIDPLUS`, `MOVE`, `SORT`, no `CONDSTORE`. **Decision for tests:** GreenMail for automated send and reply tests (CI service and e2e), Mailpit stays in `docker-compose.dev.yml` for people (web UI). Reply detection syncs by UID + UIDVALIDITY and matches headers in the app, which works on any IMAP server.

**Reply detection as built (2026-12-16).** The worker checks each account with IMAP every five minutes (`email.replies.sweep`, one `email.replies` job per account). It opens the mailbox read-only, reads only UIDs after `imap_last_uid` while UIDVALIDITY is unchanged (otherwise a date search back to the oldest promo, at most 90 days), and fetches only the envelope and `References` of each new email. Only an email whose `In-Reply-To` or `References` names a promo's Message-ID is stored: its Message-ID, UID, date and a 280-character preview of the recipient's own lines (quoted text and signatures removed). GreenMail 2.1.18 runs in `docker-compose.dev.yml` and in CI for the integration test.

**Bounce detection as built (2026-12-17, maintainer request: "How can users know if an email bounced back?").** Two sources, both honest: LinkTrack never infers a bounce from silence, and an email that lands in spam or is dropped quietly is not a bounce.
- *Refused at send time:* a permanent (5xx) SMTP refusal of the recipient, or of the message when the server names the recipient or a block, is recorded as a bounce on the failed message. Temporary (4xx) refusals are retried, and refusals about the artist's own account (Gmail's 5.4.5 daily quota, X.5.X protocol errors, 5.7.8/5.7.9/530/535 login problems) are never bounces.
- *Reported later:* the reply check already reads new mail in the artist's inbox. Mail that looks like a delivery report from its headers alone (`multipart/report`, sender `mailer-daemon`/`postmaster`, `X-Failed-Recipients`, Gmail's "Delivery Status Notification (Failure)" and Outlook's "Undeliverable:" subjects) has its first 128 KB fetched and parsed. Standard reports (RFC 3464 `message/delivery-status`, as Gmail, Outlook and Postfix send) are read field by field; only `Action: failed` with a 5.X.X status counts, so delay warnings and success notices are ignored. Reports without that part (qmail) count only when their own text shows a 5.X.X failure or clearly says delivery failed. The report is matched to a promo by the returned Message-ID (returned headers, the report's `In-Reply-To`/`References`, or the quoted text), or else by the failed address when this account sent exactly one promo there in the 90-day window; anything less certain is left alone. A bounce report is never counted as a reply.
- *What is kept:* only the category and the RFC 3463 status code (`message.bounced_at`, `bounce_reason`, `bounce_status`, migration `0017_email_bounces`), never the report or the server's text, which can quote other addresses. Categories: the address does not exist (X.1.X), the mailbox is full (X.2.2), blocked (X.7.X, or spam/policy wording), other.
- *What the artist sees:* a "Bounced" badge with the plain reason on Sent (plus a "Bounced" filter), in the campaign review, the results panel and CSV, and on the contact timeline.
- *What it changes:* only "the address does not exist" flags the contact (`contact.email_bounced_at`). That address is then held back from email (not from SoundCloud or Trackstack): the picker says why, drafts cannot be approved, an already approved email is cancelled before it goes out, a copy of the campaign leaves it out, and no follow-up is drafted. Changing the address clears it; a merge carries it with the address. A full mailbox or a block only shows the reason: the artist decides.
- *Limit:* LinkTrack sees a report only when it reaches the inbox it reads. Nodemailer uses the From address as the envelope sender, so reports go to the artist's own address, which is normally the IMAP mailbox; an account whose IMAP mailbox is a different address will not see them.

### 3.4 Dropbox
- Shared links (`?dl=0`) open a preview page. For a direct file, use `?raw=1` (inline stream) or `?dl=1` (download).
- **`rlkey` must be kept.** New links look like `https://www.dropbox.com/scl/fi/<id>/<name>?rlkey=<key>&dl=0`. Dropbox's example keeps `rlkey` when switching `dl`, so LinkTrack only removes `dl` and sets `raw=1`, keeping every other parameter. Dropbox says changing to `raw=1` "will cause an HTTP redirect", possibly to `*.dropbox.com/s/raw` or `/s/dl`. (help.dropbox.com/share/force-download, updated 2025-06-30, read 2026-12-15.)
- **Bandwidth limits** (help.dropbox.com/share/banned-links, updated 2026-10-13, read 2026-12-15): Basic, Simple and all trials **20 GB and up to 100,000 downloads per day**; Plus, Family, Professional, Essentials, Standard, Business **1 TB per day**; Advanced, Business Plus, Enterprise **4 TB per day**. Bandwidth counts data transferred when others view or download. Over the limit, sharing and links are **paused for 24 hours** (longer for repeat cases), and a link that is "shared or downloaded too many times" in 24 hours is temporarily disabled. A 10 MB promo heard fully by 2,000 people on a free account reaches the 20 GB limit, so show a warning in the UI and count bytes served if LinkTrack proxies the audio.
- **A dead or wrong shared link answers `200 text/html`**, not 404 (spike 2026-12-15). Link checks must look at the content type of the final response, not the status.
- Stream through an HTML5 `<audio>` element and measure listen depth with `timeupdate`, `ended` and `play`. ⚠️ **Still to verify with a real file** (`scripts/spikes/dropbox-link.mjs`): the redirect chain and final host (needed for the CSP), `Range` support (needed for seeking), the content type, and whether the final URL is temporary.
- **How the listening page uses it (2026-12-15).** The server streams the file through `/l/{token}/audio`: it follows Dropbox's redirects, accepts only Dropbox hosts as the final host, refuses `text/html` answers, and passes the browser's `Range` header on. The browser never sees the Dropbox URL, and the CSP needs no audio host. The proxy is tested against a mocked Dropbox only; the real-file spike above still has to confirm `Range` support. Every byte the recipient plays now also passes through the LinkTrack server, and bytes served are not counted yet.
- Future: self-hosted upload to S3-compatible storage (MinIO for self-hosters) with signed short-lived URLs. This is better for leak control and per-recipient watermarking.

### 3.4a audiowmark and LAME (checked 2026-12-18 with audiowmark 0.6.5 and LAME 3.100)
- audiowmark reads WAV, FLAC, AIFF, OGG, Opus and MP3, told apart by content, and **always writes WAV**. WAV keeps its sample rate and depth (16, 24 and 32-bit float tried). MP3 and OGG come out as 24-bit WAV, so LAME writes the marked MP3. It cannot read M4A, AAC or archives.
- Marks and keys are 128 bits. The key is passed in a file; the mark is an argument. The same input, key and mark give the same file.
- **An unmarked file also prints patterns**, all random, with exit code 0. Never trust a score: only a pattern that equals a stored mark counts.
- A mark survived MP3 at 96 kbit/s, AAC at 128, a 15-second clip, a volume change and resampling. A changed speed needs `--detect-speed`, which takes about three times as long. A file of 8 seconds could not be read back; 12 seconds could.
- **Short marks (measured 2026-12-20, audiowmark 0.6.5, strength 6, in Docker on the maintainer's Mac).** `--short 20` carries 20 bits with a block code and its check; the default 128-bit mark needs most of a minute of sound. Windows cut from the track, joined and marked as one clip: four windows of 2 s in the quiet parts were read back after MP3 128 in 8 of 8 copies, 4 × 1.5 s in 5 to 9 of 8 to 10, 4 × 1 s in 1 of 8. Loud, dense windows need more: 4 × 2 s from a −8 LUFS master with no break was read in 4 of 8, 6 × 2 s in 8 of 8. The 128-bit mark in 6 to 8 s of windows was read in 0 to 6 of 10. `--short 12` reads a little better, but gives only 4,096 marks.
- **A short mark prints no pattern in sound without one.** Its check fails, so `get` answers with no matches, where the 128-bit form prints dozens of random patterns. In 0 of more than 70 searches of unmarked originals and MP3s did a short pattern appear. A pattern still counts only when it equals a stored mark of the same track.
- `add --strength 0 --test-no-limiter <in> - 0` changes nothing: every sample of a 16 and a 24-bit WAV came out equal, so it serves as the decoder for MP3, FLAC and OGG without another program. An MP3 decodes to 24-bit WAV.
- `get` reads a file in parts. `--chunk-size 10` (minutes, the smallest it takes) keeps memory bounded for long files. Not tried: heavy edits, a mix with another track, re-recording through the air.

### 3.5 Toolchain facts (checked 2026-12-15)
- **Node.js 26** is the active LTS. Node 25+ **no longer bundles corepack**: install pnpm with `npm install -g pnpm@<version>` (also in the Dockerfile).
- **pnpm 12** blocks dependency install scripts unless `pnpm-workspace.yaml#allowBuilds` decides each one, and by default refuses versions published **less than 24 hours ago** (`minimumReleaseAge`). When a fresh version is refused, pin an older one; do not add a `minimumReleaseAgeExclude` entry without a reason.
- **TypeScript 7** (native compiler) is the latest, but `typescript-eslint` and `eslint-config-next` 16.5 support only `<6.1`. We pin 6.0.x.
- **Next.js 16.5**: `middleware.ts` is now `proxy.ts`. With Cache Components, reading cookies or headers outside `<Suspense>` fails the build, and `next start` does not support `output: "standalone"` (use `node .next/standalone/server.js`). By default `next dev` writes `AGENTS.md` (`agentRules`, `experimental.agentUpgrade`); both are off in `next.config.ts`.
- **Next.js 16.5, nonces and Cache Components** (checked 2026-12-15 in `node_modules/next/dist/docs/app/guides/content-security-policy.md` and by the listening e2e test): Next.js adds the CSP nonce from the request's `Content-Security-Policy` header only to HTML it renders for that request. A route with a prerendered static shell sends framework scripts without the nonce, and a nonce CSP blocks them all. Listening pages therefore use a layout that awaits `connection()` and exports `instant = false` (which opts the route out of the static-shell check), so the whole page renders per request.
- **Next.js 16.5 and `X-Forwarded-For`** (checked 2026-12-15 in `next/dist/server/base-server.js` and against the standalone server): Next sets `X-Forwarded-For` to the socket address only when the request has no such header (`??=`), and `proxy.ts` sees that value. A header sent by the client is passed on unchanged, so only a reverse proxy in front of LinkTrack makes it trustworthy.
- **Next.js telemetry** is on by default for `next dev` and `next build`. `NEXT_TELEMETRY_DISABLED=1` turns it off and is read from `.env` (checked in `next/dist/telemetry/storage.js`). `.env.example`, the Dockerfile and CI set it.
- **Lexical 0.54** (checked 2026-12-18 on npm, lexical.dev and in `node_modules/lexical/src`): MIT, framework-agnostic, no `eval`. The message editor uses `lexical`, `@lexical/plain-text` and `@lexical/history` directly (about 73 kB gzipped). `@lexical/react` would add a `yjs` peer dependency and Floating UI for a wrapper we can write in one component. Two gaps are handled in `src/components/message-editor/tag-editor.tsx`: a selection placed on the editor element itself ends too early when the text ends with a tag, and a click on a tag leaves no caret.
- **Better Auth 1.7** telemetry is off by default (it turns on only with `telemetry.enabled` or `BETTER_AUTH_TELEMETRY=true`). The auth config sets `telemetry: { enabled: false }` explicitly. TOTP secrets and backup codes are stored encrypted with the auth secret.
- **Better Auth 1.7.30, email confirmation and password reset** (checked 2026-12-16 in `node_modules/better-auth/dist/api/routes/{sign-up,sign-in,email-verification,password}.mjs`, `@better-auth/core/dist/types/init-options.d.mts`, and by LinkTrack's integration and e2e tests):
  - `emailAndPassword.requireEmailVerification` creates no session at sign-up and refuses sign-in with `403 EMAIL_NOT_VERIFIED`, after the password check. With `emailVerification.sendOnSignIn` that refusal also sends a fresh link.
  - With verification required, signing up with a taken address returns the same `{ token: null, user }` as a new one (a synthetic user) and calls `emailAndPassword.onExistingUserSignUp`, so the form does not reveal accounts.
  - Confirmation tokens are signed JWTs (not stored), valid `emailVerification.expiresIn` seconds. The link is `/api/auth/verify-email?token=…&callbackURL=…`. The callback comes from the request and defaults to `/`; on success it redirects there (signed in only with `autoSignInAfterVerification`, which LinkTrack leaves off: that session is created outside `/sign-in/*`, so the two-factor plugin never asks for a code), on failure to `callbackURL?error=INVALID_TOKEN` (or `TOKEN_EXPIRED`). Two links made in the same second are identical. LinkTrack overwrites the callback in every emailed link.
  - Unauthenticated `POST /send-verification-email` answers `{ status: true }` for unknown or already-confirmed addresses, with a 500 ms minimum response time.
  - `POST /request-password-reset` answers the same for unknown addresses and by default stores the reset token unhashed in `verification` as `reset-password:<token>`. `verification.storeIdentifier: "hashed"` (set by LinkTrack) stores base64url(SHA-256) of every identifier instead (reset tokens, `2fa-…` challenges, trusted devices); lookups hash first and fall back to the plain identifier, so rows from before the switch still work (`dist/db/verification-token-storage.mjs`, `internal-adapter.mjs`). `GET /reset-password/:token?callbackURL=` redirects to `callbackURL?token=` or `?error=INVALID_TOKEN`. `POST /reset-password` consumes the token once; `revokeSessionsOnPasswordReset` deletes every session.
  - Rate limiting is on with `rateLimit.enabled`. Keys are `<ip>|<path>`; `storage: "database"` needs a `rateLimit` model (`key` unique, `count`, `lastRequest` bigint) and updates it atomically. The IP comes from `X-Forwarded-For` only when the header holds exactly one address (or with `trustedProxies`); without one, production requests share a `no-trusted-ip` bucket per path. Calls through `auth.api.*` on the server are not rate limited.

### 3.6 Instagram (future)
- DMs through the official API work only for Business/Creator accounts replying to users who messaged first. Cold outreach is not supported. **Assisted queue only** if this channel is added.

### 3.7 Polar, the payment company (checked 2026-12-20 on polar.sh/docs)
- **What it is.** Merchant of record: the legal seller, so sales tax, invoices and card disputes are its job. It pays out to Israel, also to private people, through Stripe Connect Express. Starter plan: 5% + 50¢ per payment, 1.5% more for cards from outside the US, no monthly fee.
- **Why not the others.** Stripe Managed Payments does not take sellers in Israel, and plain Stripe is not offered there. Lemon Squeezy closed to new sellers. Paddle (5% + 50¢, Israel is not on its excluded list) is the backup and would be a second `BillingProvider`.
- **Account review** before the first sale, mostly automated. "Marketing & outreach" tools get a closer look, and automated outreach and lead generation are not allowed, which LinkTrack does not do (§2 of CLAUDE.md).
- **API versions live about nine months.** Requests pin `Polar-Version: 2026-10` (`POLAR_API_VERSION`), which stops working in **April 2027**. Move to `2027-01` or later before then: without it nobody can buy, and changes to plans are missed.
- **Sandbox** is a separate site, account and key (`sandbox.polar.sh`); test card 4242 4242 4242 4242.
- **Webhooks** follow Standard Webhooks: HMAC-SHA256 over `id.timestamp.body`, and the key is the decoded part after `whsec_`. Each needs an answer within 10 seconds and is tried 10 times. After 10 failed messages in a row Polar turns the endpoint off; "Send plans to Polar" turns it on again. Redirects are not followed, so a move to a new address needs that button too.
- **Prices.** A subscription keeps the price it started with when the product's price changes. Plan changes happen in Polar's customer portal.
- Not tried against the real Polar yet: the tests use a pretend one that answers like the API reference (`tests/e2e/support/fake-polar.ts`).

## 4. Tracking design (and the traps)

**Source of truth = the per-recipient listening page `/l/{token}`.** Email opens are not reliable:

- **Apple Mail Privacy Protection** pre-loads images, so pixel "opens" are fake for a large share of recipients. **Do not use tracking pixels as a signal** (off by default, and labelled "unreliable" if ever added).
- **Link scanners** (Microsoft Defender Safe Links, Gmail and corporate security gateways) **fetch links before the human does**. A server-side GET must not count as an open.

**Event rules:**
| Event | Counts when |
|---|---|
| `page_view` | Client-side JS beacon fires after the page renders, with the tab visible (Page Visibility API) and the user agent not a known bot or scanner. Server GETs alone never count. |
| `play_start` | First real play event from the player (needs user interaction). |
| `progress_25/50/75` | Actually-played time (seeks excluded) reaches 25/50/75 % of the track, once per session. |
| `complete` | Actually-played time reaches 90 % of the track. `FINISH` / `ended` alone never counts. |
| `listen_seconds` | Total of actually-played seconds (skips excluded), sent in batches and on `pagehide` via `navigator.sendBeacon`. |
| `download` | Through `/l/{token}/download` (log, then redirect). |
| `feedback` | Feedback form submitted. |
| `reply` | IMAP/Gmail detects a reply in the thread, or the artist marks it by hand (assisted channels). |

- Remove duplicate events within a session. Keep raw events and compute aggregates per recipient.
- Store a **hashed IP** (salted, rotated) and a coarse user-agent class only. No raw IPs. No fingerprinting.
- The artist's own visits (logged-in session) are never counted.
- The "Last activity" live feed is built from these events (Server-Sent Events or polling, whichever is simpler).

**Listen depth is listened time, not playhead position** (2026-12-16). Seeking is not listening: a DJ who drags the playhead to the last few seconds has heard a few seconds, and the dashboard must keep showing 0 for them, not "listened to the end". The thresholds (25/50/75 % and 90 % for "complete") live in `src/server/domain/listening/depth.ts`, shared by the page and the server. The page queues a milestone only when its measured listened time supports it, and `planBeacon` drops any depth milestone that the session's accepted listened time (already checked against wall-clock time and capped at the track's length + 10 %) does not support, with a 2 % tolerance for small length differences between the player and the stored track. Replays count towards listening time but not towards depth (2026-12-17): the page splits the track into 250 ms slots and counts each slot once, so hearing the first half twice is still 50 %. The server cannot see which parts were heard; its check against total listened time stays an upper bound. When the track's length is unknown (some SoundCloud tracks without a stored length), the server cannot re-check depth and accepts the page's milestones, which the page itself derives from listened time. In the UI, "opened" always means the recipient opened their private listening link; LinkTrack has no email-open tracking.

**Listening heat map** (2026-12-19): the page also sends which parts of the track the visit heard, as at most 32 runs of `[startMs, endMs, passes]` (passes: 1, or 2 for "again"), built from the same 250 ms slots as listen depth, so a seek or click never marks anything. Each beacon carries the whole visit's runs, so a resent one changes nothing. The server keeps them in `listen_session.heard` only when `planHeard` (`src/server/domain/listening/heard.ts`) accepts them: after a real play start, in order and inside the track, and claiming no more than the listened time the page reports, which must itself have passed on the clock. That check does not use the stored `listened_ms`, which stops at the track's length + 10 % and would refuse anyone who played the track twice. `buildHeatMap` counts people (contacts), not visits: a part is heard when at least half of it played, and "replayed" covers both one visit and coming back later. Nothing is drawn under three listeners. Raw visits are deleted by the retention setting, and the heat map forgets them too. Replacing a track's file does not reset its map.

**Feedback form** (works on mobile, no login): rating 1–5 · "Will you play it?" Yes/Maybe/No · preferred version · comment · optional "credit me in the support list" checkbox. Since 2026-12-19 the tick covers the name, comment, rating and "Will you play it?" answer (`feedback.public_quote`); older ticks asked about the name only, so shared reports show only the name for them.

*Built (2026-12-16):* "Will you play it?" is a separate row of one-tap buttons that saves on its own (`saveWillPlay`); the full form never clears it. A campaign can set `feedback_before_download`: the download then unlocks once the feedback has a rating and a non-empty comment.

**Support log and shared report** (2026-12-19): the track page keeps "where it was played" entries (`support_entry`), and the artist can make read-only report links (`track_report_link`, public page `/r/{token}`, token stored as a hash). The counts come from `getCampaignReport` and `summarizeCampaignReport`, over every campaign of the track, with a person who got it twice counted once. A name, a quote or the link of a play is shown only when that contact ticked "credit me" for this track and has not opted out; a name the artist typed has no such consent and is never shown. The credit box's hint used to mention only the name and now also mentions the comment, so credits given before this date were given under the narrower text. Erasing a contact deletes their entries; merging contacts moves them.

**Play limits** (2026-12-16): `campaign.play_limit` is the default for new recipients, copied into `listen_link.play_limit`, which the artist can change per recipient at any time. One play is one listening session with a `play_start` event, so the limit counts visits that started the track. When `plays` reaches the limit, the page shows a note instead of the player and `/l/{token}/audio` refuses new sessions; it still serves a session that already recorded `play_start` (so the last allowed play can seek and finish), and always serves the artist. With a limit set, the audio URL carries the page's signed session (`?s=`). This is a soft limit: it relies on the page's beacons, and the SoundCloud widget cannot be capped at the stream, only hidden. Listening links are now created together with the campaign recipient (token still issued only on delivery), so these settings exist before sending.

**Releases (EPs and albums)** (2026-12-20): a campaign sends one track or one release, and a person has one listening link either way. Everything is measured per track; the link keeps the totals.

- *Events:* a beacon from a release page names its `track`, and only a track that is on the link's release now is accepted; `page_view` belongs to the page. Depth, listened time and the heard parts follow the same rules as above, per track, and all tracks of a visit together must fit in the time that passed. A track counts as played when its sound starts, also when the player moved on to it by itself: the depth says how much was really heard. Opening a row, seeking or clicking never counts.
- *Totals on the link:* `plays` counts visits that played at least one track, so a play limit still counts visits and the visit that used the last play can hear the whole release. `listened_ms` and `downloads` are sums. `completed_at` is set once every track now on the release was heard to the end. `max_depth_percent` is the average over the tracks (one of four heard whole is 25 %) and never goes down. `feedback.will_play` is the best answer over the tracks.
- *One visit, one play:* the daily digest and Home count a visit that played several tracks once (`repositories/first-play.ts`).
- *One track in several places:* a track's heat map, shared report and support log suggestions include what happened to it in releases. The release's rating, comment and credit are about the whole release, so they never appear as one track's. There is no shared report for a whole release yet.
- *Live edits:* a change to a release shows at once on links already sent. A track that leaves stops playing and downloading; its numbers stay and the report says "No longer on the release".
- *Security:* audio, artwork and download addresses carry `track`; any track outside the link's release gets the closed-link answer, and the short-lived download signature covers the track. A release has no SoundCloud hand-off, because `{{soundcloud_link}}` is about one track. The fields for BPM, key, genre, best moment and version have no value for a release either, and the message screen does not offer them.

**SoundCloud link** (2026-12-17): `{{soundcloud_link}}` goes through a hand-off page on the listening link, so a press is counted as "Went to SoundCloud": an open, never a play. Details in ADR-0002, note of 2026-12-17.

**Sent squares** (2026-12-17, maintainer request): the Sent page's squares are counted over the same messages its filters select (state, campaign, track, result), and the filters sit above them. Send volume squares count messages; outcome squares count campaign recipients once (a follow-up shares its recipient's link, feedback and replies) and show their share of the people reached, or "Nobody reached yet" instead of 0 %. "Went to SoundCloud" is its own square and is never part of "Played", which counts only plays on the listening page; "Downloaded" counts downloads through `/l/{token}/download`. "Emails left today" belongs to the email accounts and is the one square the filters do not change. Each member picks and orders their squares (`member_preference.sent_tiles`, per workspace and user, null = defaults; unknown keys are ignored so a removed square cannot break the page). Plays on soundcloud.com and bounces are not shown: LinkTrack cannot see the first and does not detect the second yet.

## 5. Outreach best practices (for templates and in-app guidance)

- **Short and personal.** First line is about *them* (a recent set, release or label signing). Then one line about the track, one link, a thank-you.
- **Labels:** private streaming link, no attachments, and respect each label's demo policy (many have a form or a Trackstack inbox; store this as a contact note). Include genre, BPM, a "best moment" timestamp, similar artists and planned release window.
- **DJs:** say whether a download is available, give the extended or club version, BPM and key.
- **One follow-up draft at most**, after seven days by default, and only if there was no open or reply. Never a chain; it always needs approval.
- **Timing:** recipient's local weekday morning. Avoid weekends and big festival or conference weeks for labels.
- **Send in their morning (built 2026-12-19, maintainer decision).** An approved email waits for 09:00–11:00 in the contact's time zone (next day's window if today's has closed, no weekend rule), at a place in the window derived from the message id, so the review step shows the same time before and after approval. Pace, random gaps and the daily cap win: an email they hold past 11:00 goes when they allow, not the next morning. `campaign.deliver_in_morning` is the switch (off by default, and shown only when an email recipient has a time zone: maintainer decision, 2026-12-19); changing it re-plans that campaign's queued emails. `message.send_after` holds the earliest moment; the send job claims only due emails, and the minute sweep wakes an account when one becomes due. Without a valid time zone an email goes as before. There is no screen for the workspace's own time zone yet, so the review step shows times in the zone of the artist's device.
- **Never** mass-CC, send the same track twice to the same person within the cooldown, or keep sending after an opt-out.
- **Same track again: warn, do not block (maintainer decision, 2026-12-17).** The recipient picker used to refuse a contact who already got the track. It now shows a warning on that contact ("Already got this track by Email on 3 Dec 2026", or "already on its way" while the message waits) and still lets the artist add them, for example to send it again on another channel. Opt-outs, "do not contact" and "already in this campaign" (now per channel) still block.
- **Copy a campaign (maintainer requests, 2026-12-17 as "Run again", widened 2026-12-19).** Every campaign has a quiet "Copy" button, on its page and in the campaign list. It asks twice: first the choices and a highlighted explanation (the track; the same people again or new ones; how many already got the track; who is left out and why; nothing is sent), then a separate "Yes, make the copy". The copy is a new draft campaign named "… (copy)" with the same message, mail account and link settings. With the same people, on the same channels, every message is a draft that keeps the original's text (personal texts stay personal), and the artist lands on the review step, where each draft warns "Already got this track by …". On another track every draft gets the shared message, because a personal text was written about the old track. With new people, the artist lands on the people step. Every recipient gets a new listening link (no token, play count or event is copied). Contacts who opted out, are marked do not contact, were erased or archived, or no longer have an address on that channel (or whose email address does not exist) are left out and counted. Follow-ups and follow-up times are not copied. "Deliver in each person's morning" starts off in a copy, even when the original had it on: it is ticked per campaign, and the copy dialog does not show it, so carrying it over would turn it on unseen.
- **Campaign steps and review (maintainer request, 2026-12-20).** The main button of each step saves and opens the next one, and sits in the same place on every step. So that a double press can never send, the review step's button asks first: it names how many messages are approved, how they go out and which drafts stay behind. Warnings (missing values, already got this track, opted out) show on the closed row. Approving waits for unsaved edits, because it sends the saved text.
- **Starting texts (2026-12-20).** At most 45 words, one question, only fields that always have a value, and neutral words that fit a track and a release ("isn't released yet", never "this track").
- **Message templates (2026-12-19).** A template is only a name, a subject and a message with its merge fields as written; a preset is a whole recipe (people, account, link settings and text). Using a template copies its text into the campaign, so later changes to either never touch the other. The ready-made texts under "Start from" stay the only built-in ones; a new workspace has no templates. At most 50 per workspace.

## 6. Data model (draft)

The Phase 1 model is specified in [ADR-0003](adr/0003-data-model.md) (proposed 2026-12-15). Where they differ, the ADR wins. This draft stays as the original sketch.

```
Workspace(id, name, settings)
User(id, email, name, twoFactorEnabled)            # owned by Better Auth (plus session, account, verification, two_factor)
WorkspaceMember(workspaceId, userId, role[owner|admin|member])   # see §10.1 item 3
ArtistProfile(workspaceId, displayName, bio, links{soundcloud, instagram, spotify, beatport, website}, signature)
ArtistPicture(workspaceId, publicId, storageKey, contentType, sizeBytes)   # built 2026-12-17: one 512 px picture per workspace
Track(id, workspaceId, title, version, bpm, key, genre, artworkUrl, status[unreleased|scheduled|released], releaseDate)
TrackAsset(id, trackId, kind[soundcloud_secret|soundcloud_public|dropbox|upload], url(encrypted for secret), isPrimary)
Contact(id, workspaceId, name, alias, role[dj|producer|label|other], email, soundcloudUrl, trackstackInboxUrl, instagram,
        country, timezone, genres[], tier[A|B|C], tags[], notes, preferredChannel, labelDemoPolicy,
        doNotContact, optedOutAt, lastContactedAt)
ChannelAccount(id, workspaceId, type[smtp_imap|gmail_api], fromName, fromEmail, credentials(encrypted), dailyCap, paceMinSec, paceMaxSec)
Template(id, workspaceId, name, channel, subject, body, version)
Release(id, workspaceId, title, archivedAt)   # EP or album, 2026-12-20
ReleaseTrack(releaseId, trackId, position[1..20])
Campaign(id, workspaceId, trackId | releaseId, name, status, scheduledAt, defaults{expiryDays, allowDownload})
CampaignRecipient(id, campaignId, contactId, channel, listenLinkId)
Message(id, campaignRecipientId, subject, body, renderedBody, state, approvedAt, sentAt, error, providerMessageId, threadId, idempotencyKey,
        bouncedAt, bounceReason, bounceStatus)   # bounce tracked apart from state, like replies (2026-12-17)
ListenLink(id, campaignRecipientId, tokenHash, expiresAt, revokedAt, allowDownload)
ListenEvent(id, listenLinkId, type, value, sessionId, trackId?, uaClass, ipHash, createdAt)   # trackId only on a release
ListenLinkTrack(listenLinkId, trackId, plays, maxDepthPercent, listenedMs, completedAt, downloads, willPlay)   # releases only
ListenSessionTrack(listenSessionId, trackId, listenedMs, heard)   # releases only
Feedback(id, listenLinkId, rating, willPlay, favoriteTrackId?, preferredVersion, comment, publicCredit, createdAt)
Reply(id, messageId, receivedAt, snippet, source[imap|gmail|manual])
DownloadMark(id, workspaceId, listenLinkId, trackId, mark(random, unique), firstDownloadedAt, lastDownloadedAt)   # leak finder, 2026-12-18
WatermarkKey(id, workspaceId, keyEncrypted)   # one per workspace
SupportEntry(id, workspaceId, trackId, contactId?, supporterName?, kind[radio|dj_set|chart|playlist|other], outlet, playedOn, url)   # 2026-12-19
TrackReportLink(id, workspaceId, trackId, tokenHash, label, expiresAt?, revokedAt?, createdBy)
AuditLog(id, workspaceId, actor, action, entity, entityId, meta, createdAt)
```
**Sample data (2026-12-19, migration `0034_sample_data`).** `track`, `contact`, `campaign` and `suppression` carry `is_sample`; everything else hangs off the sample campaign and goes with it. New code that sends, or that counts activity across real use (admin numbers, digests, plan limits), must leave these rows out: `findNotContactable` and `checkRecipientContactable` already refuse them, and `repositories/sample-data.ts` has the `notSample…` conditions. The squares on Home and the Sent page count either sample rows (labelled, while there is nothing real) or real rows, never both (`messageInSample`). Sample rows are read-only and get no listening token.

Store only a **hash** of the listening token, as with password-reset tokens. The plain token exists only in the sent message.

## 7. Privacy and compliance

- **GDPR:** contacts are business contacts processed under *legitimate interest*. Provide per-contact **export and delete**, honour opt-outs on every channel, and keep data to the minimum. The listening page shows a one-line notice ("This page records listening activity so the artist can see your feedback") linking to a privacy page the instance owner can edit.
- **CAN-SPAM / similar:** an accurate From, a working unsubscribe, and a physical address field in settings (optional, included in the footer when set).
- **Self-hosters are the data controller.** The README must say so. LinkTrack (the project) receives no data. **No telemetry** unless it is opt-in and documented.
- Retention setting: delete raw `ListenEvent`s after N months and keep the aggregates.
- **Google sign-in** (2026-12-17, maintainer request): optional, off unless `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set. Scopes `openid email profile` only. Google learns that the artist signs in to this instance; recipients are never involved. New Google accounts pass the same sign-up rule; linking to an existing account needs the email confirmed on both sides (Better Auth defaults); an account with two-factor sign-in cannot get a session through Google. Sign in with Apple was left out for now: it needs a paid Apple Developer account.
- **Profile picture** (2026-12-17, maintainer request): one per workspace, shown in the app and on listening pages. The browser crops and re-encodes it, which drops EXIF data such as the GPS position; the server strips metadata again and keeps only a 512 px WebP or JPEG. It is served from the instance's own origin (allowed by the listening page CSP's `img-src 'self'`), so no third party sees a recipient's visit. Removing it deletes the file.
- **Marks in downloads** (2026-12-18, maintainer request): a download through a listening page carries an inaudible mark that is unique to the link. Stored: the random mark, the link and track it belongs to, and the first and last counted download. The file itself holds no name or id. The listening page says so beside the download button, and so do the privacy notice and the privacy policy. Deleting the contact, link or track deletes the mark. A file an artist checks is deleted when the check ends, and the result is kept in memory for an hour. A published `/privacy` page must carry the same part; the template has it.
- **Problem reports** (2026-12-20, maintainer request): artists report a problem from Help, and an admin answers in the admin area. Stored in `support_ticket`: the workspace, the account, what the artist wrote (up to 4,000 characters), the page (a path without query string or fragment; the secret part of `/l/` and `/r/` links and any long token-like part replaced by `…`, or a few words the artist typed), the app version (`APP_VERSION`), the status, the admin's answer and the dates. Not stored: IP address, browser, device or screenshots. The words are never logged, and the admin log holds only the ticket id and status. The cap of five reports an account and hour is counted from the reports themselves, so no other record is kept. Deleting the workspace or the account deletes its reports. A new answer sends a short email through the instance mailer (`SYSTEM_SMTP_*`), when one is set, that points to the app and does not include the answer. Admins see the reporter's name and email, as on the users list. A published `/privacy` page should mention problem reports.
- **Payments** (2026-12-20, maintainer request): off unless `POLAR_ACCESS_TOKEN` is set. When an artist presses a buy button, Polar gets the email address of their account and the workspace id, and whatever they type on Polar's page; nothing is sent before that, and recipients are never involved. LinkTrack keeps Polar's ids for the customer and the subscription, the plan, its state and dates (`workspace_subscription`), and for each message its id, type, state and amount (`billing_event`), never a name, address or card. Payment records stay without the workspace when it is deleted. Deleting an account in LinkTrack does not delete it at Polar, which keeps invoices by law.
- **Legal pages** (2026-12-18): terms, privacy and refund pages are written and published in the admin area from templates (`src/server/legal/templates`), which need a person's review. The draft and the published text are stored apart (`legal_page`). `/privacy` falls back to the built-in text, which names no payment company; before payments are turned on, the published privacy page must.

## 8. Roadmap and acceptance criteria

**Phase 0 — Foundation**
Repo hygiene files (CLAUDE.md §9), Next.js + TS + Tailwind + shadcn scaffold, Drizzle + Postgres, Better Auth with 2FA, pg-boss worker, Docker Compose (+ Mailpit for dev), CI (lint, typecheck, test, build), env validation, logger with redaction, i18n setup, ADR-0001 (stack).
✅ *`docker compose up` gives a working login. CI is green on a PR.*

**Phase 1 — MVP (email end-to-end)**
Artist profile · tracks and assets · contacts (CRUD, CSV import, tags, dedupe) · SMTP/IMAP channel account with a test-connection button · campaign wizard (track → recipients → compose with merge fields → preview every message → approve) · paced, idempotent sending · listening page (SoundCloud widget + Dropbox audio) with tracking and feedback · reply detection · campaign funnel dashboard and CSV report · contact timeline · opt-out.
✅ *E2E: create track → campaign → approve → email arrives in Mailpit → open link → play → feedback → dashboard shows each step. Opted-out contact cannot be selected.*

**Phase 2 — Channels and productivity**
SoundCloud and Trackstack assisted queues (keyboard-driven, built) · AI draft openers (optional) · follow-up drafts (built) · scheduling in recipient timezone (built) · templates library · per-track support list · PDF campaign report · live activity feed and notifications.

*Built (2026-12-16):* Follow-up drafts are created once, after seven days, only when the initial message was neither opened nor replied to, was sent within the last 30 days, and the contact remains reachable. The artist can choose a later creation time in the workspace time zone. The worker creates drafts only; they still require explicit review and approval. A follow-up draft is dropped as soon as the recipient opens the link or replies; approval and the send job check again (open, reply, opt-out, revoked link) and cancel a follow-up that is no longer wanted. Follow-ups are approved one by one, never with "Approve all".

*Built (2026-12-17):* **Send by hand** (`/sent/queue`, inside Sent; optional `?campaign=` filter). Approving a SoundCloud or Trackstack message moves it to `awaiting_manual`. The list shows one message at a time with Copy message (C), Open profile (O), Mark as sent (S), Skip/next (J) and back (K); buttons carry `aria-keyshortcuts`, focus follows the current message and results are announced in a polite live region. Copy runs a server action that re-checks opt-out and do-not-contact (and, for a follow-up, that it is still wanted, as the email send job does), issues a fresh listening token tied to the message (`listen_link_token.message_id`; the first token starts the link's expiry, a second copy adds another valid token) and returns the text with the link plus the workspace opt-out line pointing to `/l/{token}/opt-out` (no postal address, no tracking). When the Clipboard API is missing or refuses, the text is shown selected in a read-only field. Mark as sent re-checks the opt-out and requires that the message was copied at least once, so what went out carried its link; it then sets `sent_at` and the contact's `last_contacted_at`. A message to someone who opted out is cancelled with reason `suppressed`. "Open profile" only ever opens the normalized `https://soundcloud.com/<name>` or `https://tstack.link/<handle>` address. Assisted messages have no subject and no `channel_account_id`, so they never count against the email pace or daily cap.

*Built (2026-12-17):* **One contact, several channels.** `campaign_recipient` is unique per `(campaign_id, contact_id, channel)` (migration `0015_recipient_per_channel`), replacing "one channel per contact per campaign" (ADR-0003 decision 4). Each channel is its own recipient with its own message, listening link and stats, so the Sent rates, campaign report and contact timeline count per channel; the report CSV and the timeline name the channel.

**Phase 3 — Protection and scale**
Self-hosted audio upload (S3/MinIO) with signed URLs · per-recipient audio watermark (built) · Gmail API adapter · multi-user workspaces (label mode) · Instagram assisted channel · advanced analytics (channel and template performance).

*Built (2026-12-18):* **Leak finder** ([design](superpowers/specs/2026-12-18-leak-finder-design.md)). `src/server/services/marked-downloads.ts` decides for every download: a WAV or MP3 upload, or a Dropbox download link to a WAV, MP3, FLAC, AIFF, OGG or Opus file, goes out as the recipient's own marked copy, or not at all (the recipient is asked to try again in a minute). FLAC and AIFF leave as WAV, OGG and Opus as MP3 320. Other files go out unmarked and the campaign page warns the artist. Copies are kept in `UPLOADS_DIR/.marked/` for a day after their last use, up to 2 GB, and the web process, which makes them, cleans them up. One file is marked at a time (the hosted server has 2 CPUs), each with 60 seconds, at strength 6 and without audiowmark's limiter, so a null test against the master leaves about -51 dB. `/leaks` checks one file at a time for the whole server, in the background. Both programs must be on the server's `PATH` (they are in the `web` image); without them downloads work as before and no screen mentions marks. `pnpm test:marks` tests the real programs and runs in the image's `marks-check` stage.

*Built (2026-12-19):* **Compressed copy for streaming.** Listening pages and the artist's players stream a 320 kbps constant-bitrate MP3 copy of every uploaded WAV instead of the WAV itself, because bandwidth is the main running cost of a small server. The worker makes it with LAME (`src/server/audio/stream-encoder.ts`, run like the marking programs: no shell, no app secrets in its environment, niced, 15 minutes per file), one file at a time through the `stately` queue `tracks.stream-copies`. A sweep every minute picks up new uploads, and the run at worker start is the backfill for older files; it also gives failed files one more try and removes half-made `*.encoding` files older than an hour. MP3 uploads stream as they are. The copy is stored next to the upload (`track_audio.stream_key`, `stream_size_bytes`, `stream_failed_at`), is not counted against the storage limit, and is deleted with the upload or when it is replaced; a copy finished after its upload was removed is deleted at once. Pages ask for the copy with `copy=1` only when it existed as the page was made, so a player that started on the WAV keeps getting byte ranges of the WAV; a copy missing from disk falls back to the original. Waveforms are still drawn from the original, and downloads always give the original (marked by the leak finder). Audio stays same-origin, so the listening page CSP (`media-src 'self'`) is unchanged. Measured 2026-12-19 on one core of an Apple laptop (LAME 3.100 in Docker): a 6-minute 16-bit 44.1 kHz WAV of 63.5 MB became a 14.4 MB MP3 in about 15 s (23 %), a 6-minute 24-bit 48 kHz WAV of 103.7 MB a 14.4 MB MP3 in about 15 s (14 %). LAME read 16, 24 and 32-bit integer, 32-bit float, WAVE_FORMAT_EXTENSIBLE, mono and 96 kHz WAV files. The worker image ships LAME and mounts the uploads volume; without LAME, the worker logs it once and the originals stream.

## 9. Environment variables

In use (the source of truth is `src/lib/env.ts` and `.env.example`):

```
DATABASE_URL=                 # required
APP_URL=                      # required, public base URL (used in listening links)
AUTH_SECRET=                  # required, ≥ 32 chars
ENCRYPTION_KEY=               # required, 32-byte base64; encrypts channel credentials and secret links
ENCRYPTION_KEY_PREVIOUS=      # optional, only while rotating ENCRYPTION_KEY (SECURITY.md)
ALLOW_SIGNUP=false            # optional; see §10.1 item 4
LOG_LEVEL=info                # optional
UPLOADS_DIR=./data/uploads    # optional; uploaded audio and profile pictures
SYSTEM_SMTP_HOST=             # optional; the instance mailer for account emails (confirmation, password reset)
SYSTEM_SMTP_PORT=587 / SYSTEM_SMTP_SECURITY=starttls / SYSTEM_SMTP_USERNAME= / SYSTEM_SMTP_PASSWORD=
SYSTEM_MAIL_FROM= / SYSTEM_MAIL_FROM_NAME=LinkTrack   # From is required with a host
PLANS_ENABLED=false           # optional; Basic, Pro and Max
POLAR_ACCESS_TOKEN= / POLAR_SANDBOX=false   # optional; sells plans through Polar (§3.7)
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

1. **License: not decided.** AGPL-3.0-only was an earlier proposal, not a final decision. Do not create a `LICENSE` file until the maintainer decides; see [OPEN_QUESTIONS](OPEN_QUESTIONS.md).
2. **Name:** "LinkTrack" / `linktrack` is the working name for packages and images. The name check (below) is still open.
3. **Hosting:** self-hosted first. Users join workspaces through a `workspace_member` table (user, workspace, role) instead of a `workspaceId` column on the user, so label mode needs no migration of the auth tables. See ADR-0001.
4. **Sign-up:** the first user to sign up creates the workspace and becomes its owner. After that, sign-up is closed unless `ALLOW_SIGNUP=true`, in which case each new user gets their own workspace. Invites come with label mode (Phase 3).
5. **UI languages:** English only in Phase 0 and Phase 1. The layout is RTL-ready (logical CSS properties, `dir` derived from the locale). Hebrew is planned for Phase 2.
6. **Audio hosting:** links only (SoundCloud secret links and Dropbox) in Phase 1. First-party upload stays in Phase 3.

### 10.1a Decided (2026-12-15, during Phase 1; these replace items 3, 4 and 6 above where they differ)

1. **Audience and simplicity.** Users are ordinary DJs and producers, not technical people: no jargon (SMTP, IMAP, ports) on the main path, presets everywhere, advanced settings behind a link. "The app should be very simple."
2. **Hosting: hosted first.** The maintainer runs one LinkTrack website that artists sign up to; each artist gets their own workspace. Self-hosting stays supported for technical users. This replaces the "first user owns the instance" default for the hosted deployment (follow-up: open sign-up with a workspace per artist).
   - *Built (2026-12-16):* public sign-up is safe to open once the instance mailer (`SYSTEM_SMTP_*`, a mailbox of the instance, never an artist's) is set: new accounts confirm their address before getting a session, "Forgot password?" sends a one-time reset link, and auth rate limits live in Postgres. Artists can also opt in to an aggregate daily digest through this mailer; that preference defaults off. The maintainer then sets `ALLOW_SIGNUP=true` (README, "Opening sign-up to other artists"). Without the mailer, account confirmation and digests are off. Still open: which email service sends the hosted instance's account emails.
3. **Email connection.** Guided setup now: pick Gmail, iCloud Mail or Yahoo Mail and paste one app password; LinkTrack fills in the servers (§3.3). "Sign in with Google / Microsoft" (OAuth) comes later, once the maintainer registers the apps and Google verifies the `gmail.send` scope. Outlook.com needs Microsoft sign-in, because it no longer accepts app passwords.
4. **Audio upload.** Artists upload WAV and MP3 files, played with a waveform player (SoundCloud-style) on the Tracks page and the listening page. Files are stored on the server's own disk first; S3-compatible storage can come later. This replaces item 6's "links only".
   - *Built (2026-12-15):* one uploaded file per track in `track_audio`, stored under `UPLOADS_DIR` with a random key. The browser decodes the file while uploading (Web Audio `decodeAudioData`, which handles WAV and MP3 in every current browser) and saves 800 peak values, so the server needs no audio tools. When a track has an uploaded file, the listening page plays it instead of the SoundCloud or Dropbox link. *Waveform detail (2026-12-16):* new uploads save 4,096 peak values, legacy 800-value waveforms remain supported, and finer pixel bars with a gentle amplitude curve make quieter passages more visible. *Downloads (2026-12-16):* uploaded files are downloadable through the usual log-then-redirect route. The file is tagged while it streams, without changing the stored copy: an ID3v2.4 tag (TIT2, TPE1, TBPM, TKEY, TCON, COMM; TPUB is supported but tracks have no label field yet) in front of an MP3, replacing any tag it had, or an `id3 ` chunk at the end of a WAV with the RIFF size fixed. A WAV whose chunks cannot be read safely goes out unchanged. Byte ranges are served from the tagged whole. A Dropbox download link, when the artist added one, wins over the upload. Not yet: cleaning up files left behind when a workspace is deleted, and S3-compatible storage for the hosted instance.
5. **Nicknames, contact lists and presets.** Each contact can have a nickname, usable as `{{nickname}}` in messages. Contacts can be grouped in named lists. Campaign presets (list, message, link settings) let a new track become a fully drafted campaign in one step. Presets only draft: the artist still approves every message (CLAUDE.md §2.1).

6. **Listening page infrastructure (2026-12-15).** Bundle Caddy in Docker Compose as the reverse proxy, so `X-Forwarded-For` is trustworthy for rate limits (follow-up). Fetching artwork on the server is accepted. The SoundCloud player's IP disclosure stays, covered by the privacy notice; uploaded audio plays first. The real Dropbox file test can wait.

7. **Visual style (2026-12-15).** Retro pixel look, dark first: orange primary, neon purple second colour, neon green for good news. Geist Pixel only for display text (titles, buttons, labels, numbers), Geist Sans for reading and typing. The first logo (four bars on an orange tile) stays.

8. **Plans (2026-12-18, partly built).** Basic 1 GB, Pro 10 GB, Max 50 GB of upload storage by default. *Since 2026-12-20 a site admin sets each plan's name, text, storage and prices under Admin, Plans* (maintainer decision; it replaces "limits are code, not settings", design §6.4). The values in `src/server/domain/plans.ts` are the defaults, used until the first save and always while `PLANS_ENABLED` is off. Settings live in `plan_catalog` (one row) and `plan_setting`, are read on every request, and each save needs a preview and writes old and new values to the admin log. Prices are whole numbers of the currency's smallest unit; `shownPlans()` is the only way plans reach a page for artists or visitors, and it leaves amounts out while "Show prices" is off. Basic has no price, because every account has it without paying. A benefit becomes a setting only when the app enforces it: today that is storage alone. A workspace's plan is the higher of a paid one and one given by a site admin. Plans are switched on per server with `PLANS_ENABLED` (2026-12-19, default off), apart from taking payments. *Since 2026-12-20 plans are sold through Polar (§3.7)*, off until the server has a key. `billingStatus()` is the only answer to "can this be bought", and it says no while a key, plans, shown prices, the three legal pages or the current prices at Polar are missing. A payment counts only when Polar says so, in a signed message or when asked, never because the artist came back from the payment page. Nothing outside `src/server/billing/` knows Polar. Off, every workspace is `unlimited`: nothing is locked and storage follows `STORAGE_LIMIT_MB`. On, every workspace is Basic unless it was given a plan, and Settings → Plan shows it. Over the limit only refuses new uploads; nothing is deleted and stored tracks keep playing. Plans never change sending pace or daily caps. Design: `docs/superpowers/specs/2026-12-18-admin-and-plans-design.md`.

### 10.2 Still open

1. **Name check.** "LinkTrack" is a generic term and other products use similar names. Check GitHub, npm and domains, and trademarks in key markets, before public launch. Found 2026-12-18: a Shopify link-tracking app is also called LinkTrack, and LinkTrackr is a link-cloaking product. `linktrack.app` had no registration record that day; the maintainer wants it.
2. **License.** Choose the project license and contribution terms before publishing a `LICENSE` file or describing the project as open source.
3. **Code of Conduct contact.** `CODE_OF_CONDUCT.md` needs a contact method for reports before public launch.
4. **Repository publication.** The checkout has no public repository URL yet. After publication, add the GitHub Actions status badge and replace the clone URL placeholder in the README.
5. **Hosted instance mail provider.** Choose the instance mail service before opening hosted sign-up.
6. **Pre-publication security reporting.** Choose a private, monitored contact method until GitHub private advisories are available.

## 11. Glossary

- **Promo:** an unreleased track sent to DJs or press before release.
- **Release:** an EP or album: 2 to 20 of the artist's own tracks under one title, sent as one promo.
- **Demo:** an unsigned track sent to a label for consideration.
- **Support / support list:** DJs who play or say they will play the track. Used in label pitches and press.
- **Secret link:** SoundCloud private-track URL containing an `s-` token.
- **Assisted queue:** a UI flow where LinkTrack prepares each message and the human sends it on the external platform.
- **A&R:** label staff who find and sign music.

## 12. Sources (checked 2026-12-15)

- SoundCloud Direct Messages: https://help.soundcloud.com/hc/en-us/articles/10643669361435
- SoundCloud API group (messaging not in API): https://groups.google.com/g/soundcloudapi/c/uBY5G-hityg
- SoundCloud developer docs: https://developers.soundcloud.com/docs/api
- SoundCloud API explorer (read 2026-12-20): https://developers.soundcloud.com/docs/api/explorer/open-api
- SoundCloud Widget API: https://developers.soundcloud.com/docs/api/html5-widget
- Trackstack: https://trackstack.app/ · Inbox: https://trackstack.app/products/inbox · Help: https://www.trackstack.app/help · Terms (read 2026-12-20): https://www.trackstack.app/terms
- Inflyte: https://inflyteapp.com/ · FAQ: https://inflyteapp.com/faq · Promo engine: https://plus.inflyteapp.com/the-feedback-loop-that-actually-works-inside-inflytes-promo-engine/
- DropTrack: https://droptrack.freshdesk.com/support/solutions/articles/9000029462-how-does-droptrack-work- · Reviews: https://www.g2.com/products/droptrack/reviews
- Gmail API scopes: https://developers.google.com/workspace/gmail/api/auth/scopes
- Google OAuth FAQ (Testing status, 7-day expiry, SMTP scope): https://support.google.com/cloud/answer/13463817
- Restricted scope verification: https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification
- Gmail sending limits (Workspace): https://knowledge.workspace.google.com/admin/gmail/gmail-sending-limits-in-google-workspace?hl=en
- Gmail SMTP settings and limits: https://developer.nylas.com/docs/cookbook/email/gmail-smtp-settings/ · https://nodemailer.com/usage/using-gmail
- Gmail email sender guidelines and FAQ (one-click unsubscribe, bulk threshold, enforcement; read 2026-12-15): https://support.google.com/a/answer/81126 · https://support.google.com/a/answer/14229414
- Yahoo sender best practices (read 2026-12-15): https://senders.yahooinc.com/best-practices
- RFC 8058, one-click unsubscribe: https://www.rfc-editor.org/rfc/rfc8058
