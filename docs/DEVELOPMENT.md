# Development guide

How LinkTrack is built, how to run it on your computer and how to test it.
Start with [CONTRIBUTING.md](../CONTRIBUTING.md) for the workflow, and
[CLAUDE.md](../CLAUDE.md) for the product rules and conventions.

## Tech stack

| Concern | Choice |
|---|---|
| Language | TypeScript (strict) |
| Framework | Next.js 16 (App Router, Server Components, Server Actions) |
| Database | PostgreSQL 16+ with Drizzle ORM and committed migrations |
| Auth | Better Auth (email and password, TOTP two-step sign-in) |
| Background jobs | pg-boss in a separate worker process |
| Email | Nodemailer (SMTP) to send, ImapFlow (IMAP) to detect replies, optional Gmail API |
| Validation | Zod at every boundary |
| UI | Tailwind CSS, shadcn/ui, Recharts; dark theme first, WCAG 2.1 AA |
| i18n | next-intl, RTL-safe layout |
| Tests | Vitest (unit and integration), Playwright (end to end) |
| Deploy | Docker Compose (`postgres`, `migrate`, `web`, `worker`), Caddy for HTTPS on a server |

## Architecture

```mermaid
flowchart LR
  Artist[Artist browser] --> Web[Next.js web app]
  Recipient[Recipient browser] -->|private listening page| Web
  Web <--> DB[(PostgreSQL<br/>app data + pg-boss queue)]
  Worker[Background worker] <--> DB
  Web -->|account mail| SMTP[SMTP provider]
  Worker -->|approved promo email| SMTP
  Worker -->|reply checks| IMAP[Artist IMAP inbox]
```

The web app serves the artist's screens and the public listening pages. The
worker sends approved email, checks for replies and runs scheduled jobs.
Postgres holds the app data and the job queue. Every table is scoped to a
workspace, so one instance can host many artists, and every message moves
through an explicit, logged state machine (`draft → approved → queued → sent`).

## Local development

You need Node.js 26 (see [`.nvmrc`](../.nvmrc)), pnpm 12 and Docker. Copy
`.env.example` to `.env` and set `AUTH_SECRET` and `ENCRYPTION_KEY`, then:

```bash
npm install -g pnpm@12                          # Node 25+ has no corepack
pnpm install
docker compose -f docker-compose.dev.yml up -d  # Postgres, Mailpit and GreenMail
pnpm db:migrate
pnpm db:seed                                    # optional: fictional data to sign in with
pnpm dev                                        # http://localhost:3000
pnpm worker:dev                                 # background worker, in a second terminal
```

`pnpm db:seed` fills an empty development database with one fictional
artist, three tracks (details only, no audio), eight contacts on
`example.com` or with `linktrack-seed` handles, and one campaign with
messages in draft, approved and sent, plus a few listening visits and one
feedback answer, so Home and the campaign results have something to show. It
prints the email and a new random password to sign in with. It goes through
the app's own repositories and services, sends nothing (email stays in
draft; Trackstack and Instagram messages are marked as sent by hand) and
contacts no other site. It is only for a database on this computer: it
refuses with `NODE_ENV=production`, when `APP_URL` is not on `localhost`,
`127.0.0.1` or `::1`, and on a database that already has an account, so to
start over, drop and recreate the database and run `pnpm db:migrate` again. If `OWNER_EMAIL` is set, unset
it for the run.

Listening pages play only MP3s. The worker makes one of every WAV, FLAC and
AIFF, with LAME (and audiowmark for FLAC and AIFF) when they are on your
`PATH`. Without them, upload an MP3 to hear a track on its listening page.

Mailpit catches all development email at `http://localhost:8025`, and
GreenMail provides IMAP for reply tests. Never use real email credentials or
send real email from development or tests.

## All commands

```bash
pnpm db:generate --name <name>       # generate a SQL migration from schema changes
pnpm db:migrate                      # apply migrations to DATABASE_URL
pnpm db:studio                       # browse the database
pnpm db:seed                         # fill an empty dev database with fictional data, print the sign-in
pnpm lint                            # ESLint
pnpm typecheck                       # next typegen + tsc --noEmit
pnpm format                          # Prettier (format:check in CI)
pnpm theme:contrast                  # WCAG contrast of every app theme and accent, as Markdown tables
pnpm test                            # Vitest unit tests
pnpm test:integration                # Vitest against Postgres; recreates linktrack_test
pnpm test:e2e                        # Playwright; recreates its own databases, runs the leak check jobs
pnpm test:marks                      # marked downloads with audiowmark, LAME and flac on the PATH
docker build --target marks-check .  # the same check inside the image that ships them
pnpm build && pnpm start             # standalone production build
pnpm worker:build && pnpm worker:start  # bundle and run the worker
pnpm keys:rotate                     # re-encrypt stored secrets after changing ENCRYPTION_KEY
pnpm auth:reset-password <email>     # new password for an account, signed out everywhere
pnpm admin:grant <email>             # make an account a platform admin (--revoke removes it)
```

In the Docker stack, the last three run as
`docker compose run --rm migrate node dist/<name>.cjs` (`keys-rotate`,
`auth-reset-password`, `admin-grant`). The full list is in
[CLAUDE.md §5](../CLAUDE.md#5-commands).

## Project structure

```
src/
  app/              Next.js routes: (app) artist screens, l/[token] listening pages,
                    c/[token] catalog pages, r/[token] shared reports, api/ handlers
  server/
    domain/         pure business logic, unit tested
    db/             Drizzle schema and migrations
    repositories/   workspace-scoped data access
    services/       orchestration: campaigns, sending, tracking, replies
    channels/       email adapters (SMTP, IMAP, Gmail API) and the SoundCloud API
    jobs/           pg-boss job handlers
    audio/          download marking and MP3 stream copies
    crypto/         encryption at rest, token generation
  components/       shared UI
  i18n/             next-intl messages
  lib/              env parsing, logger, small utilities
worker/             worker entrypoint
tests/              end-to-end, integration and marks tests (unit tests sit next to the code)
scripts/server/     linktrack.app's install, backup, restore, update and move-domain scripts
docs/               guides, project context and ADRs
```

## Testing

Unit tests run with `pnpm test`. The integration and end-to-end suites create
and drop their own databases; never point them at your development database.
Test-only variables and screenshot capture are in
[CONTRIBUTING.md](../CONTRIBUTING.md).
