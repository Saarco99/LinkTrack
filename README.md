# LinkTrack

Send unreleased music to hand-picked DJs, producers and labels from your own email, then see who listened and replied.

LinkTrack is built for independent artists who want personal outreach without losing track of their music, contacts or responses. Every message stays a draft until you approve it. The project is in early development; the license and public repository are not finalized.

**CI:** [GitHub Actions workflow](.github/workflows/ci.yml). A live status badge will be added when the repository is published.

## What works today

- **Track library:** WAV and MP3 uploads with a waveform player; private SoundCloud and Dropbox links; SoundCloud details filled from its official oEmbed endpoint.
- **Contacts:** CSV import, lists, genres, tags, duplicate review and merge, SoundCloud profile pictures, and warmth based on first-party listening activity.
- **Campaigns:** reusable presets and message templates, copying a campaign, starting texts, names and links as tags you click in, a live preview of what each person gets, a personal message for each recipient, and explicit approval before sending. One contact can get the same campaign by email, on SoundCloud, on Trackstack and on Instagram, each with its own private link; a contact who already got the track shows a warning instead of being blocked.
- **Send by hand for SoundCloud, Trackstack and Instagram:** these platforms have no way for apps to start a conversation, so approved messages wait in a keyboard-friendly list: copy the message with its private link, open the profile, inbox or Instagram chat, send it there, mark it as sent. LinkTrack never automates these sites.
- **Careful email delivery:** messages send one at a time from the artist's SMTP account, with pacing, a daily cap and retry protection. Replies are detected through IMAP or can be marked by hand.
- **Daily digest:** artists can opt in to one plain-text email with the previous day's first-party opens, plays, feedback and replies. It uses the instance mailer when configured and is off by default.
- **Campaign reports:** a per-campaign funnel shows sent, opened, played, completed, feedback and replies, with a CSV export of recipient outcomes.
- **Follow-up drafts:** after seven days without an open or reply, LinkTrack can create one follow-up draft. Messages older than 30 days never get one. Artists can adjust its creation time (up to 30 days after sending) in their workspace time zone, then review and approve it like any other message.
- **Inbox check:** a live checklist points out known promotion and spam signals and suggests personal fixes. Providers keep their exact rules private, so it is not a placement guarantee.
- **Private listening pages:** a unique link per recipient, first-party open and playback activity, listening depth, feedback and "Will you play it?" choices. Links can expire or be revoked; play limits and feedback-before-download are available.
- **Downloads:** off by default; optional per recipient, feedback-gated, and tagged for DJ software. Uploaded audio stays on the instance.
- **EP and album promos:** send a release of 2 to 20 tracks behind one private link per person, with plays, answers and downloads for every track.
- **Support log and shareable report:** note where a track was played, and give a label or the press a read-only link with the numbers, the plays and quotes. Names and quotes appear only for people who agreed to be credited.
- **Leak finder:** every WAV and MP3 download carries an inaudible mark that is unique to one recipient's link, and recipients are told so. Drop a leaked file on the Find the leak page to see whose copy it was. It names the copy, not the person who leaked it, and does not cover recordings of the stream. Included in the Docker image; from source it needs [audiowmark](https://github.com/swesterfeld/audiowmark) and LAME on the `PATH`.
- **Lighter streaming:** listening pages stream a 320 kbit/s MP3 copy of each uploaded WAV, made in the background, so a listen uses about a quarter of the data or less. Downloads stay the original file. Included in the Docker image; from source the worker needs LAME on the `PATH`, and without it the WAV streams as it is.
- **Artist profile:** name, bio, links and a profile picture (cropped in the browser, metadata stripped), shown in the app and on listening pages.
- **Your own look:** colours and a logo on every listening page, with a live preview. Ready-made looks or your own colour; LinkTrack picks shades that stay readable on every combination. On a site with plans on, saving one is part of Pro and Max, and so are a heading font, a background picture and your own words for the page's question, buttons and feedback labels.
- **Artist catalog:** one private page per person with more of your music, at one lasting address. They listen, answer per track and download what you allow; first messages can carry the link. Per-person turn off and end date, results with a CSV. On a site with plans on, part of Pro and Max, like optional link buttons in emails.
- **Account security:** password sign-in, optional TOTP, email confirmation and password reset when the instance mailer is configured.

Email is sent automatically; SoundCloud, Trackstack and Instagram messages are sent by the artist from the send-by-hand list. Sent includes the contact timeline, and each campaign review includes its results and CSV export. See the [feature ideas](docs/FEATURE_IDEAS.md); the rest of section F is not approved.

## Screenshots

These screenshots use fictional names and `example.com` addresses. They are generated from a seeded test workspace; the capture spec and command are documented in [CONTRIBUTING.md](CONTRIBUTING.md).

| Home | Tracks |
|---|---|
| ![Home dashboard](docs/screenshots/home-desktop.png) | ![Track library](docs/screenshots/tracks-desktop.png) |

| Contacts | Campaign review + Inbox check |
|---|---|
| ![Contacts list](docs/screenshots/contacts-desktop.png) | ![Inbox check on desktop](docs/screenshots/campaign-review-desktop.png) |

![Inbox check on an iPhone 13 viewport](docs/screenshots/inbox-check-iphone-13.png)

## Self-host with Docker Compose

On a fresh Ubuntu or Debian server (for example a Google Cloud VM), one script installs everything with HTTPS and nightly backups: see [DEPLOY.md](docs/DEPLOY.md). The steps below are the manual way.

You need Docker Engine and the Docker Compose plugin. Once the repository is published, clone it from its GitHub page:

```bash
git clone <LinkTrack repository URL> linktrack
cd linktrack
cp .env.example .env
```

Set the required values in `.env`:

```bash
openssl rand -base64 48  # AUTH_SECRET
openssl rand -base64 32  # ENCRYPTION_KEY
openssl rand -hex 24     # POSTGRES_PASSWORD
```

Put each generated value into its matching variable. Keep `ENCRYPTION_KEY` backed up; losing it makes encrypted links and mail credentials unreadable. Then start the stack:

```bash
docker compose up -d
```

The stack starts Postgres, applies migrations, and runs the web app and worker. Visit `APP_URL` (default `http://localhost:3000`) and create the first account; it owns the initial workspace. Turn on two-factor sign-in under **Security**.

For a public instance, put LinkTrack behind HTTPS on a domain you control. The reverse proxy must replace `X-Forwarded-For` with the visitor's address. Read [SECURITY.md](SECURITY.md) before opening sign-up or handling real recipient data.

### Sending from an artist account

Connect the artist's own email account under **Email**. For a hosted multi-artist instance, configure the separate instance mailer and `ALLOW_SIGNUP=true`; every new account must confirm its address. See [`.env.example`](.env.example) and [SECURITY.md](SECURITY.md).

When using a custom sending domain, configure SPF, DKIM and DMARC with the email provider. LinkTrack sends personal, paced messages and includes opt-out support; these steps improve sender authentication but cannot guarantee inbox placement.

## Local development

Use Node.js 26 and pnpm 12. Copy `.env.example` to `.env`, set `AUTH_SECRET` and `ENCRYPTION_KEY`, and start the local services:

```bash
npm install -g pnpm@12
pnpm install
docker compose -f docker-compose.dev.yml up -d
pnpm db:migrate
pnpm dev
pnpm worker:dev # in a second terminal
```

The development stack includes Postgres, Mailpit (SMTP capture and web UI at `http://localhost:8025`) and GreenMail (IMAP tests). Development mail is captured locally; do not use real email credentials or send real email from tests.

Run checks with dedicated test databases. These suites recreate their own test databases; do not point them at your development database:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
pnpm test:e2e
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for environment variables, test database setup and screenshot capture.

## Architecture

```mermaid
flowchart LR
  Artist[Artist browser] --> Web[Next.js web app]
  Web <--> DB[(PostgreSQL<br/>app data + pg-boss queue)]
  Worker[Background worker] <--> DB
  Web -->|account mail| SMTP[SMTP provider]
  Worker -->|approved promo email| SMTP
  Worker -->|opt-in daily digest| SMTP
  Worker -->|reply checks| IMAP[Artist IMAP inbox]
```

The web app handles the UI and authenticated actions. A separate worker sends approved email, checks replies and runs scheduled jobs. Postgres stores application data and the pg-boss queue. Artists' promo email is sent from each artist's own account; the optional instance mailer sends account confirmation, recovery and opted-in daily digests.

## Privacy and safety

- Nothing is sent without the artist's explicit approval. AI and automation only prepare drafts.
- LinkTrack does not automate SoundCloud, Instagram or Trackstack messaging or use private APIs.
- Listening links are random, per recipient, revocable and expirable. Downloads are off by default.
- Opt-outs are enforced across channels, and personal data is minimized.
- Daily digests are opt-in, aggregate first-party counts only, and use the instance mailer only when it is configured.
- Listening pages use first-party tracking only and disclose it to recipients. There are no third-party analytics trackers.
- Self-hosters control the data and are responsible for their instance, backups and legal obligations. LinkTrack's maintainers receive no instance data.
- If a recipient uses the SoundCloud player, SoundCloud receives the request and can see the recipient's IP address; the listening-page notice explains this.

## Roadmap

See [FEATURE_IDEAS.md](docs/FEATURE_IDEAS.md) for proposed work. It is a candidate list rather than a promise; the unbuilt part of section F is explicitly unapproved.

## Documentation

Start at the [documentation index](docs/README.md). The separate programs in the Docker image, the fonts, icons and lists inside the app, and their licences are in [THIRD_PARTY.md](THIRD_PARTY.md). Security reports must be private; see [SECURITY.md](SECURITY.md). LinkTrack is licensed under the [Functional Source License 1.1, Apache 2.0 future license](LICENSE) (FSL-1.1-ALv2): you may use, change and run it for your own use, but not offer it to others as a competing service. Each version becomes Apache-2.0 two years after its release.
