# CLAUDE.md — LinkTrack

This file guides Claude Code in this repository. Read it fully at the start of every session.
Background research, platform limits and open decisions are in [`docs/PROJECT_CONTEXT.md`](docs/PROJECT_CONTEXT.md). Read that file before designing any feature that touches a channel, tracking, email delivery or personal data.

---

## 1. What LinkTrack is

LinkTrack is a **web app, offered at [linktrack.app](https://linktrack.app), with its code open on GitHub,** that lets music artists send **unreleased tracks** privately to hand-picked DJs, producers and labels, and follow every response in one dashboard.

Core loop:

1. **Track library.** Each track has metadata, a private SoundCloud link and/or a Dropbox link, an optional public link, and the artist's profile links.
2. **Campaign.** Pick one track or release, then pick recipients per channel: **Email**, **SoundCloud DM**, **Trackstack**, **Instagram**, **WhatsApp**.
3. **Compose.** Write one message with merge fields, or a personal message per recipient.
4. **Review and approve.** The artist sees every message exactly as it will be delivered and approves it explicitly.
5. **Deliver.** Email is sent automatically. Every other channel goes through an **assisted queue** ("Send by hand"): copy, open the profile, inbox or chat, mark as sent.
6. **Track.** Each recipient gets a **unique listening page**. LinkTrack records opens, plays, listen depth, downloads, feedback and replies, and shows them on the dashboard and in a contact timeline.

Audience: independent DJs, producers and small labels, most of them not technical. Keep every screen very simple (no jargon such as SMTP on the main path). The maintainer hosts one instance, linktrack.app, that artists sign up to, one workspace each, with free and paid plans. It is the only supported way to use LinkTrack; running your own copy is allowed by the licence but not a supported product (maintainer decision, 2026-12-23; `docs/adr/0006-hosted-only.md`). See `docs/PROJECT_CONTEXT.md` §10.1a and §4 below for the multi-tenancy rule.

## 2. Non-negotiable product rules

These override any feature request. If a task conflicts with one, stop and explain.

1. **Nothing is sent without explicit approval.** No auto-send, no auto follow-ups. AI writes drafts only.
2. **No automation that breaks a platform's terms of service.** Never build bots, headless browsers or reverse-engineered private APIs for SoundCloud, Trackstack, Instagram or any other platform. Use official APIs, or the assisted-queue pattern.
3. **Unreleased audio is confidential.** Listening links are unguessable, per-recipient, revocable and expirable. Downloads are off by default. Never put audio URLs or secret tokens in logs, analytics or error reports.
4. **Recipients are people with rights.** Every email includes an opt-out line by default; the artist may turn the line off in Email settings (maintainer decision, 2026-12-18), but every listening page keeps its own opt-out link. Opt-outs and "do not contact" are enforced on every channel. Store as little personal data as possible (see `docs/PROJECT_CONTEXT.md` §7).
5. **No third-party trackers** on listening pages. All tracking is first-party and disclosed in a short notice on the page.
6. **Deliverability before volume.** Paced sending, daily caps and plain personal emails. LinkTrack is not a bulk mailer and must never become one.

## 3. Tech stack

| Concern | Choice | Notes |
|---|---|---|
| Language | TypeScript, `strict: true` | No `any` without a comment that explains why |
| Framework | Next.js (App Router) | Server Components by default; Server Actions for mutations. Next.js 16 differs from older versions: read the docs bundled in `node_modules/next/dist/docs/` before relying on memory |
| Package manager | pnpm | Node version in `.nvmrc` (current LTS). Node 25+ has no corepack: install pnpm with `npm install -g pnpm` |
| Database | PostgreSQL 16+ | |
| ORM / migrations | Drizzle ORM + drizzle-kit | Migrations are committed. Never edit a migration that has been merged |
| Auth | Better Auth | Email + password, TOTP 2FA |
| Background jobs | pg-boss (Postgres-backed queue) | Runs in a separate `worker` process. No vendor-locked queues |
| Email send | Nodemailer (SMTP) | Default, works with any provider. Gmail API adapter is optional |
| Email replies | ImapFlow (IMAP) | Gmail API adapter is optional |
| Validation | Zod | At every boundary: forms, actions, route handlers, env, jobs |
| UI | Tailwind CSS + shadcn/ui, Recharts for charts | Dark theme first, accessible (WCAG 2.1 AA) |
| i18n | next-intl | English default. RTL-safe layout (logical CSS properties) |
| Tests | Vitest (unit/integration), Playwright (e2e) | |
| Lint/format | ESLint + Prettier | |
| Deploy | Docker Compose (`web` + `worker` + `postgres`), Caddy for HTTPS | Runs linktrack.app through `scripts/server/*` (`docs/DEPLOY.md`). Keep these working: the live server updates from this repository |

Do not add a dependency without stating why in the PR description. Prefer well-maintained, permissively licensed packages that are compatible with the project license.

## 4. Architecture

```
src/
  app/                    # Next.js routes (App Router)
    (app)/                # authenticated artist UI: dashboard, tracks, contacts, campaigns, settings
    l/[token]/            # PUBLIC recipient listening page + event/feedback/download endpoints
    api/                  # route handlers (webhooks, health, unsubscribe)
  server/
    db/                   # Drizzle schema, client, migrations
    domain/               # pure business logic (no framework imports) — easy to unit test
    channels/             # channel adapters (see below)
    jobs/                 # pg-boss job definitions and handlers
    services/             # orchestration: campaigns, sending, tracking, replies
    crypto/               # encryption at rest, token generation
  components/             # shared UI (shadcn/ui lives in components/ui)
  lib/                    # small shared utilities, env parsing (src/lib/env.ts)
worker/                   # worker entrypoint (runs pg-boss handlers)
tests/                    # e2e (Playwright); unit tests live next to source as *.test.ts or *.test.tsx
docs/                     # project docs, ADRs in docs/adr/
```

**Channel adapters.** A channel LinkTrack sends on by itself implements `AutomaticChannelAdapter` in `src/server/channels/types.ts`:

- `EmailSmtpAdapter`: automatic send through SMTP, reply detection through IMAP.
- `EmailGmailAdapter`: optional, OAuth (`gmail.send`); read the caveats in PROJECT_CONTEXT first.
- **SoundCloud, Trackstack, Instagram, WhatsApp:** assisted queue only, so they have no adapter. LinkTrack sends nothing on them: `src/server/domain/assisted-queue.ts` holds the rules of each channel (where "Open" leads, the text to paste) and `src/server/repositories/assisted-queue.ts` keeps the list. Why each one is sent by hand is in PROJECT_CONTEXT §3.

Adding a channel means adding an adapter, or its rules in the assisted queue. It never means changing campaign logic.

**Multi-tenancy.** Every domain table has a `workspaceId`, and every query is scoped by it, from day one. There are three exceptions. What a listener does in the track pool belongs to a user (ADR-0007, being built). "Sent to you" finds emails by the confirmed address of an account across workspaces, in `src/server/repositories/sent-to-you.ts` alone (ADR-0011). Private pools are shared by people of several workspaces; who is in one and may hear a track is asked in `src/server/repositories/private-pool-access.ts` alone (ADR-0012, being built). An account may have no workspace: every page, action and route of the artist app that reads or changes data asks for one with `requireMember` or `findMember`. linktrack.app has one workspace per artist; a copy without a licence has one account (ADR-0005). The data model must not block multi-user workspaces (label mode) later.

**Message lifecycle** (explicit state machine in `src/server/domain/`):
`draft → approved → queued → sent | failed` (assisted channels: `approved → awaiting_manual → sent`). Then `replied` and `opted_out` are tracked separately. Every transition is logged.

**Sending is idempotent.** Each send job carries an idempotency key (`messageId`). A retry must never deliver twice. Retries use exponential backoff and respect the per-account pacing and daily cap.

**Secrets at rest.** SMTP/IMAP passwords and OAuth tokens are encrypted with AES-256-GCM using `ENCRYPTION_KEY`. They are never returned to the client.

## 5. Commands

> Keep this section accurate as the project grows. If a command changes, update it here in the same commit.

```bash
pnpm install                                   # install deps (pnpm 12, Node 26)
docker compose -f docker-compose.dev.yml up -d # dev Postgres, Mailpit and GreenMail (set DEV_POSTGRES_PORT if 5432 is taken)
pnpm dev                                       # web app on http://localhost:3000 (reads .env)
pnpm worker:dev                                # background worker with reload (separate terminal)
pnpm db:generate --name <name>                 # generate a SQL migration from schema changes
pnpm db:migrate                                # apply migrations to DATABASE_URL
pnpm db:studio                                 # browse the database (drizzle-kit studio)
pnpm db:seed                                   # fill an empty dev database: a fictional artist, tracks, contacts,
                                               # one campaign (draft, approved, sent) and listening activity; prints
                                               # the sign-in; sends nothing; refuses in production, when APP_URL is not
                                               # localhost, 127.0.0.1 or ::1, and on a database with an account
pnpm lint                                      # ESLint
pnpm typecheck                                 # next typegen + tsc --noEmit
pnpm test                                      # Vitest unit tests
pnpm test:integration                          # Vitest against Postgres; recreates the linktrack_test database each run
pnpm test:e2e                                  # Playwright; recreates the linktrack_e2e and linktrack_mail_e2e databases each run
                                               # (global setup also starts a worker that runs only the leak check jobs)
                                               # (a second instance on E2E_PORT+1 has the mailer on Mailpit, for account emails)
docker build --target marks-check .            # check marked downloads with the real audiowmark, LAME and flac, in the image that ships them
pnpm test:marks                                # same check on this machine; fails when the programs are not on the PATH
E2E_EXTERNAL_BASE_URL=http://localhost:3000 pnpm test:e2e  # same suite against a running, empty instance
                                               # (feature specs also need E2E_DATABASE_URL and E2E_AUTH_SECRET for that instance;
                                               # the account email specs run only against the instances the suite starts)
pnpm format                                    # Prettier write (format:check in CI)
pnpm theme:contrast                            # print the WCAG contrast of every app theme and accent as Markdown tables; exits 1 if one fails
pnpm build                                     # Next.js standalone build
pnpm start                                     # run the standalone build (reads .env)
pnpm worker:build && pnpm worker:start         # bundle and run the worker (dist/worker.cjs)
docker compose up -d                           # full production stack (postgres, migrate, web, worker), as linktrack.app runs it
sudo ./scripts/server/install.sh                # public Ubuntu/Debian server: Docker, HTTPS (Caddy), nightly backups (docs/DEPLOY.md)
sudo ./scripts/server/backup.sh                 # back up the server's database and uploads now (restore.sh, update.sh alongside)
                                               # (with BACKUP_GCS_BUCKET and BACKUP_GCS_PASSPHRASE in .env, also an encrypted copy to Google Cloud)
sudo ./scripts/server/restore.sh --cloud [date] # list the off-site copies, or download, decrypt and restore one
bash tests/server/backup.test.sh               # a backup, a loss and a restore with real files and a fake docker (Linux; as root it also checks file owners)
bash tests/server/offsite.test.sh              # off-site backup and restore checks with fake docker and gcloud (Linux with gpg; CI also runs shellcheck -x)
bash tests/server/disk.test.sh                 # which local backups are kept and how the Docker build cache is capped, with a fake docker (Linux, bash 4+)
bash tests/server/public-ip.test.sh            # how install.sh finds the server's public IP, with fake ip, hostname and curl (bash 4+)
bash tests/server/update.test.sh               # update.sh stops before a restart when a setting is wrong, with fake docker and git
bash tests/server/settings.test.sh             # the settings check of the server scripts with the real compose files (Docker, after pnpm worker:build)
sudo ./scripts/server/move-domain.sh <address>  # move a running server to a new web address; links already sent keep working
pnpm keys:rotate                               # re-encrypt stored secrets after changing ENCRYPTION_KEY (see SECURITY.md)
docker compose run --rm migrate node dist/keys-rotate.cjs  # same, in the Docker stack
                                               # (on a public server, put `-f docker-compose.yml -f deploy/docker-compose.server.yml`
                                               # after `docker compose` in every `run --rm migrate` command)
pnpm auth:reset-password <email>               # print a new random password for an account, sign it out everywhere (--disable-two-factor also turns 2FA off)
docker compose run --rm migrate node dist/auth-reset-password.cjs <email>  # same, in the Docker stack
pnpm admin:grant <email>                       # make an account a platform admin (--revoke removes it); /admin needs two-step sign-in
docker compose run --rm migrate node dist/admin-grant.cjs <email>  # same, in the Docker stack
pnpm licence:keygen --out <folder>             # maintainer only: make the licence key pair outside the repo (private key chmod 600; prints the public key)
pnpm licence:sign --key <file> --licensee <name> --host <host> [--max-accounts N] [--expires YYYY-MM-DD]  # print a licence for LINKTRACK_LICENCE (ADR 0005); neither reads .env
```

**Maintainer only on linktrack.app:** the `sudo ./scripts/server/*` commands and `pnpm licence:keygen` / `pnpm licence:sign` work on linktrack.app's server or the maintainer's keys, so contributors and their assistants do not run them. `pnpm admin:grant` is fine on your own development database; on linktrack.app only the maintainer runs it. The `tests/server/*` checks are safe to run anywhere.

`pnpm db:seed` is a contributor tool for development databases only (it is not in the Docker image). It writes fictional people only (`example.com` addresses, `linktrack-seed` handles, no SoundCloud contacts) through the same repositories and services as the app, and points the email account at the dev Mailpit.

Local email testing uses **Mailpit** (in `docker-compose.dev.yml`) as a fake SMTP server with a web UI at http://localhost:8025. Mailpit has **no IMAP** (only POP3), so reply detection is tested against **GreenMail** (also in `docker-compose.dev.yml`, IMAP on port 3143); see `docs/PROJECT_CONTEXT.md` §3.3. Never send real emails from tests or seeds.

## 6. Coding conventions

- Small, focused modules. Business rules go in `server/domain` as pure functions. UI and route handlers stay thin.
- Validate all external input with Zod. Parse env once in `src/lib/env.ts` and fail fast on a missing variable.
- Every Server Action and route handler checks auth and workspace scope first, and returns typed results. No thrown strings.
- Use `crypto.randomBytes(16+)` (base64url) for listening tokens, never sequential IDs, and compare tokens in constant time.
- Dates are stored in UTC. Display them on the artist's clock, which follows their device. Never ask for or name a time zone (maintainer decision, 2026-12-29).
- Accessible UI: labels, focus states, keyboard navigation (the assisted queue must be fully keyboard-driven).
- Every user-facing string goes through next-intl. No hard-coded copy in components.
- No dead code, no commented-out code, no `console.log` in committed code (use the logger in `src/lib/logger.ts`, which redacts tokens and emails).
- Comments explain *why*, not *what*.

## 7. Testing and definition of done

A task is done only when **all** of these are true:

1. `pnpm lint && pnpm typecheck && pnpm test` pass locally.
2. New logic has tests. Required test areas: merge-field rendering, message state machine, send pacing and daily caps, idempotent sending, token generation and validation, opt-out enforcement, event counting (including bot filtering).
3. UI changes were checked in the browser (light check of the happy path and one error state).
4. Migrations are generated and committed, and `pnpm db:migrate` works on a fresh database.
5. Docs are updated where behaviour changed: README, `.env.example`, this file's §5, `docs/PROJECT_CONTEXT.md`.
6. No secrets, real personal data, or audio files are in the diff.

Report results honestly. If something was not run or not verified, say so.

## 8. Git workflow

This is a public open-source repository. The history must be clean and professional.

**Branches**
- `main` is always releasable and protected. **Never commit directly to `main`.**
- Work on short-lived branches: `feat/<scope>-<short-desc>`, `fix/…`, `refactor/…`, `docs/…`, `chore/…`, `test/…`, `ci/…`.
- One branch per task or issue. Rebase on `main` before opening a PR.

**Commits** follow [Conventional Commits](https://www.conventionalcommits.org/):
```
<type>(<scope>): <imperative summary, ≤ 72 chars, no period>

<body: what changed and WHY, wrapped at 72 chars>

Refs #<issue>
```
- Types: `feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `build`, `ci`, `chore`, `revert`. Breaking changes use `!` plus a `BREAKING CHANGE:` footer.
- Scopes: `campaigns`, `contacts`, `tracks`, `listen`, `tracking`, `billing`, `email`, `soundcloud`, `trackstack`, `dashboard`, `auth`, `db`, `jobs`, `ui`, `i18n`, `deploy`, `deps`.
- Atomic commits: one logical change each, and each commit builds and passes tests.
- Commit at logical checkpoints without asking. **Ask before** `git push`, opening or merging PRs, tagging, or releasing.

**Authorship: keep AI out of the history**
- Commits are authored **only** by the developer's configured git identity. Never change `git config user.*`.
- **Never** add `Co-Authored-By: Claude…`, "Generated with Claude Code", `Claude-Session:` or any other AI attribution to commit messages, PR titles or bodies, code comments, changelogs or release notes.
- The repo's `.claude/settings.json` turns attribution off. If a trailer still appears, remove it before committing and tell the developer.

**Never**
- `git push --force` to a shared branch (`--force-with-lease` on your own feature branch only, and only when asked).
- Rewrite published history, skip hooks (`--no-verify`), or commit with failing checks.
- Commit `.env*` (except `.env.example`), credentials, database dumps, audio files or large binaries.

**PRs** use the template in `.github/pull_request_template.md`: summary, why, screenshots for UI, test notes, migration notes, checklist. Squash-merge into `main` with a Conventional Commit title.

**Releases** are cut by the maintainer only. They use SemVer (`vX.Y.Z` tags) and keep `CHANGELOG.md` in [Keep a Changelog](https://keepachangelog.com/) format. Update the `Unreleased` section in the same PR as the change.

## 9. Open-source hygiene

- Repository essentials (create in Phase 0): `README.md`, `LICENSE`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md` (Contributor Covenant), `SECURITY.md`, `CHANGELOG.md`, `.env.example`, issue and PR templates, CI workflow (lint, typecheck, test, build on every PR), Dependabot or Renovate, `.editorconfig`, `.nvmrc`.
- **License:** FSL-1.1-ALv2 (maintainer decision, 2026-12-22; replaces AGPL-3.0-only of 2026-12-21; see `docs/PROJECT_CONTEXT.md` §10 and `docs/adr/0004-license-fsl.md`). Anyone may use, change and run it for their own use; nobody but the maintainer may offer it to others as a competing service. Each version becomes Apache-2.0 two years after release. Ask the maintainer before changing it.
- **Hosting:** linktrack.app is the only supported way to use LinkTrack (`docs/adr/0006-hosted-only.md`). Public docs point artists there; there is no public self-hosting guide or quick start. `docs/DEPLOY.md` is the maintainer's guide to how linktrack.app is deployed. The code is open so people can read it and contribute.
- Nothing in the code is specific to one artist. Names, links, branding and copy come from settings or env. Seeds and fixtures use **fictional** people and `example.com` addresses only.
- Every env variable is documented in `.env.example` with a comment. The app runs with only the required ones set, and optional features turn themselves off cleanly.
- Write ADRs (`docs/adr/NNNN-title.md`) for decisions that are hard to reverse: stack, data model, tracking approach, license.

## 10. Security checklist (every PR touching these areas)

- Auth and workspace scope checked on every server entry point.
- Public `/l/[token]` routes: rate-limited, no enumeration (same response for invalid, expired and revoked tokens), no PII in the page source beyond the recipient's own first name.
- Download route logs the event, then redirects to a short-lived URL. It never exposes the permanent source link when it can be avoided.
- CSRF protection on mutations, secure cookies, strict CSP on listening pages (allow only the SoundCloud widget origin and the audio host).
- Encrypted secrets, rotated by re-encrypting with a new `ENCRYPTION_KEY`, documented in `SECURITY.md`.
- Dependencies audited in CI (`pnpm audit` or the Dependabot alerts).

## 11. How to work in this repo

1. Read this file and the relevant section of `docs/PROJECT_CONTEXT.md`.
2. For anything bigger than a small fix, post a short plan first (files, data model changes, tests), then implement.
3. When an external API's behaviour matters (SoundCloud widget, Gmail limits, Dropbox links), **check the official docs** and record what you found in `docs/PROJECT_CONTEXT.md` with the date. Platform facts change.
4. Ask instead of guessing when a choice is the maintainer's: license, branding, pricing, anything that sends data to a third party.
5. Keep changes scoped to the task. Note unrelated issues as follow-ups (GitHub issues) instead of fixing them silently.
