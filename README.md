# LinkTrack

Send unreleased tracks privately to hand-picked DJs, producers and labels, and follow every response in one dashboard.

LinkTrack is open-source and self-hosted. You run it on your own server, and your music, contacts and listening data stay there.

> **Status: early development (pre-alpha).** The foundation is in place: accounts, two-factor authentication, workspaces, background jobs and self-hosting. Track library, campaigns, email sending and listening pages are next. Do not use it for real promos yet.

## What it will do

1. **Track library.** Each track has its metadata, a private SoundCloud or Dropbox link, and your profile links.
2. **Campaigns.** Pick a track and the people to send it to, by email, SoundCloud DM or Trackstack.
3. **Personal messages.** One message with merge fields, or a personal note per recipient.
4. **Review and approve.** You see every message exactly as it will be delivered. **Nothing is sent without your approval.**
5. **Delivery.** Email goes out automatically, slowly and within daily caps. SoundCloud and Trackstack go through an assisted queue where you send each message yourself, because those platforms do not allow automation.
6. **Tracking.** Every recipient gets their own private listening page. You see who opened it, how far they listened, what they thought, and who replied.

## Principles

- **Nothing is sent without explicit approval.** AI only drafts.
- **No bots or scraping.** Official APIs or assisted queues only.
- **Unreleased audio is confidential.** Links are per recipient, unguessable, revocable and expirable. Downloads are off by default.
- **Recipients have rights.** Every email has an opt-out, and opt-outs apply on every channel.
- **No third-party trackers.** Tracking is first-party and disclosed on the listening page. See [ADR-0002](docs/adr/0002-tracking-approach.md).
- **Not a bulk mailer.** Paced sending and daily caps.

## Self-hosting quickstart

You need a machine with [Docker](https://docs.docker.com/get-docker/) and Docker Compose.

```bash
git clone <this repository> linktrack
cd linktrack
cp .env.example .env
```

Edit `.env` and set at least:

| Variable | How to set it |
|---|---|
| `APP_URL` | The public URL people will use, for example `https://promo.yourname.com`. Use `http://localhost:3000` to try it locally. |
| `AUTH_SECRET` | `openssl rand -base64 48` |
| `ENCRYPTION_KEY` | `openssl rand -base64 32`. **Back it up.** Data encrypted with a lost key cannot be recovered. |
| `POSTGRES_PASSWORD` | `openssl rand -hex 24` |

Then start it:

```bash
docker compose up -d
```

This builds the images, starts Postgres, applies database migrations, and starts the web app and the background worker. Open `APP_URL` (by default http://localhost:3000) and **create your account. The first account owns the instance**, and sign-up closes after it. Turn on two-factor authentication under **Security**.

Useful commands:

```bash
docker compose ps                 # status; web should be "healthy"
docker compose logs -f web worker # logs (tokens and emails are redacted)
docker compose pull && docker compose up -d --build   # update after git pull
```

For a public instance, put LinkTrack behind a reverse proxy with HTTPS (for example Caddy or Traefik), and serve it from your own domain. Listening links on your own domain look more trustworthy and help email deliverability. The reverse proxy must set `X-Forwarded-For` (replacing any value the visitor sent): the rate limits on listening pages and on sign-in, sign-up and password reset count requests per client address, and they read it from that header.

### Opening sign-up to other artists

By default only the first account gets in. To let other artists sign up, each with a private workspace of their own:

1. Set the instance mailer in `.env` (`SYSTEM_SMTP_HOST`, `SYSTEM_SMTP_PORT`, `SYSTEM_SMTP_SECURITY`, `SYSTEM_SMTP_USERNAME`, `SYSTEM_SMTP_PASSWORD`, `SYSTEM_MAIL_FROM`; see [`.env.example`](.env.example)). Use a transactional email service or a dedicated mailbox on your own domain, with SPF, DKIM and DMARC set up.
2. Set `ALLOW_SIGNUP=true`.
3. Run `docker compose up -d` to apply the change.
4. Check it: sign up with a second address you own, confirm it from the email, then use **Forgot password?** on the sign-in page.

With the mailer set, every new account must confirm its email address before it can sign in, sign-up gives the same answer for an address that already has an account (its owner gets an email instead), and **Forgot password?** sends a 30-minute, one-time reset link that signs the account out everywhere. Without the mailer, sign-up needs no confirmation, so do not open sign-up without it.

### Configuration

Every variable is documented in [`.env.example`](.env.example). Only `APP_URL`, `AUTH_SECRET`, `ENCRYPTION_KEY` and `POSTGRES_PASSWORD` are required for Docker Compose. Optional features turn themselves off when their settings are missing. The app and the worker refuse to start when a required value is missing or invalid, and they name the variable in the log.

### Backups

Data lives in two volumes: the database in `postgres-data` and uploaded audio in `uploads`. Back up both regularly:

```bash
docker compose exec postgres pg_dump -U linktrack linktrack > linktrack-$(date +%F).sql
docker compose cp web:/app/data/uploads ./uploads-$(date +%F)
```

The uploads are unreleased music: keep those backups as private as the server.

Keep `.env` (especially `ENCRYPTION_KEY` and `AUTH_SECRET`) backed up separately and safely. To change `ENCRYPTION_KEY` without losing data, follow the rotation steps in [SECURITY.md](SECURITY.md#rotating-keys).

### Account recovery

With the instance mailer set (see above), use **Forgot password?** on the sign-in page. Without it, or if you also lost access to your mailbox, reset the password from the server's shell:

```bash
docker compose run --rm migrate node dist/auth-reset-password.cjs you@example.com
```

It prints a new random password once, signs the account out on every device and records the reset in the audit log. Sign in with the new password and keep it in your password manager (there is no screen to change it yet). If you also lost your authenticator app and your backup codes, add `--disable-two-factor`, then turn two-factor authentication on again under **Security**. From a source checkout, run `pnpm auth:reset-password you@example.com` instead.

Anyone who can run commands on the server can reset any account this way, so keep shell and Docker access restricted.

### Sending email from your own domain

Email sending arrives in the next release. When you send from a custom domain, set up **SPF**, **DKIM** and **DMARC** records with your mail provider, or your promos will land in spam. LinkTrack keeps volumes low and messages personal, and it adds a one-click unsubscribe header to every email. Gmail and Yahoo honour that header only when LinkTrack is served over **https** (`APP_URL`) and your DKIM signature covers the `List-Unsubscribe` and `List-Unsubscribe-Post` headers; most providers sign every header.

## Privacy

- **You are the data controller.** Your instance stores your contacts and their listening activity. LinkTrack (the project) receives no data from it.
- **No telemetry.** LinkTrack sends nothing to its authors or third parties. The Docker images also disable Next.js build telemetry.
- Listening pages will show recipients a short notice that activity is recorded, with a link to a privacy page you can edit.

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md) for the full setup. In short:

```bash
npm install -g pnpm@12
pnpm install
cp .env.example .env                              # fill in AUTH_SECRET and ENCRYPTION_KEY
docker compose -f docker-compose.dev.yml up -d    # Postgres, Mailpit (fake mail server) and GreenMail (test inbox)
pnpm db:migrate
pnpm dev                                          # http://localhost:3000
pnpm worker:dev                                   # second terminal
```

Architecture and decisions: [`docs/adr/`](docs/adr/). Background research and roadmap: [`docs/PROJECT_CONTEXT.md`](docs/PROJECT_CONTEXT.md).

## Security

Please report vulnerabilities privately. See [SECURITY.md](SECURITY.md).

## License

[GNU Affero General Public License v3.0](LICENSE). If you run a modified version of LinkTrack as a service for others, you must publish your changes under the same license.
