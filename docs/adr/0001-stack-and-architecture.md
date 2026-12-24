# ADR-0001: Stack and architecture

- **Status:** Accepted. The self-hosted product in the Context is superseded by [ADR-0006](0006-hosted-only.md) (2026-12-23): LinkTrack is offered as linktrack.app; the stack and architecture are unchanged.
- **Date:** 2026-12-15
- **Deciders:** maintainer

## Context

LinkTrack is a self-hosted web app. One artist (or a small label) runs it on a small server or a home machine, so it must:

- install with one command and run on modest hardware,
- keep everything inside the instance (no required SaaS, no vendor-locked queues),
- send email reliably and slowly, with retries that never deliver twice,
- keep unreleased audio links and mail credentials confidential,
- stay open to a hosted, multi-user version later without a rewrite.

The contributors we expect know TypeScript and React. Fewer moving parts matter more than raw throughput: the busiest instance sends a few hundred messages a day.

## Decision

### Runtime and language
- **TypeScript with `strict: true`** everywhere. Node.js current LTS (pinned in `.nvmrc`).
- **pnpm** as the package manager. Node 25+ no longer ships corepack, so contributors install pnpm with `npm install -g pnpm`. The version is pinned in `package.json#packageManager`.
- **TypeScript 6.0.x**, not 7.x, because `typescript-eslint` and `eslint-config-next` do not support 7 yet. Revisit when they do.

### Web app
- **Next.js (App Router)**, with Server Components by default and Server Actions for mutations.
- **Cache Components on** (`cacheComponents` and `partialPrefetching`). Next.js says both become the default in its next major release, so we start there. Pages that read the session do so inside a `<Suspense>` boundary. Next.js also renders a signed-in page when nobody is looking: once more after each page, and ahead of time for every link in view, to fill the browser's prefetch cache. Those renders never wait for the database, so the session check calls `io()` first and they stop there (2026-12-24). Without it, opening one page ran 99 to 149 queries instead of 12 to 40.
- **`output: "standalone"`** for a small production image.
- **Tailwind CSS + shadcn/ui**, dark theme first, logical CSS properties so right-to-left languages work.
- **next-intl** without locale prefixes in URLs. The locale comes from a cookie, then the instance default. English only for now (see PROJECT_CONTEXT §10.1).

### Data
- **PostgreSQL 16+** is the only stateful service. It also holds the job queue.
- **Drizzle ORM + drizzle-kit** with committed SQL migrations in `src/server/db/migrations`. The **`pg` (node-postgres)** driver is used by the app, Better Auth and pg-boss, so there is one driver and one set of connection settings.
- **Primary keys are UUIDs.** Better Auth is configured to use UUIDs too, so all ids have one shape.
- **Multi-tenancy:** every domain table has a `workspace_id`, and every query filters by it. Users join workspaces through `workspace_member (workspace_id, user_id, role)`. The auth tables stay as Better Auth defines them.

### Auth
- **Better Auth** with email and password and the **TOTP two-factor plugin**, through its Drizzle adapter.
- **Sign-up policy** (enforced in a Better Auth database hook): the first user creates the instance's workspace and becomes its `owner`. After that, sign-up is refused unless `ALLOW_SIGNUP=true`, in which case each new user gets their own workspace. The rule is a pure function in `src/server/domain/` with unit tests.
- Pages under `(app)/` are protected twice: `proxy.ts` does a cheap redirect when there is no session cookie, and the server checks the real session before reading any data. The proxy check is only a convenience. It is never the security boundary.

### Background work
- **pg-boss** (Postgres-backed queue) in a separate **`worker`** process (`worker/index.ts`). Web requests never send email themselves. They enqueue jobs.
- Jobs are defined in `src/server/jobs/`. Each has a Zod-validated payload and a handler that can be tested without a queue.
- The worker is bundled with esbuild for production. In development it runs with `tsx`.

### Cross-cutting
- **Env** is parsed once with Zod in `src/lib/env.ts`. It is read lazily, so `next build` works without runtime secrets, and the app checks it at startup in `instrumentation.ts`, so a missing variable stops the server before it serves traffic.
- **Logging:** a small JSON-lines logger in `src/lib/logger.ts`, with no dependency. It redacts listening tokens, SoundCloud secret-link tokens, URL query strings, email addresses and known secret keys before anything is written.
- **Validation:** Zod at every boundary.
- **Secrets at rest:** AES-256-GCM with `ENCRYPTION_KEY`. The key is required from the first release so later features never need a breaking env change.

### Delivery
- **Docker Compose**: `postgres`, a one-off `migrate` service, `web` and `worker`. `docker-compose.dev.yml` runs Postgres and **Mailpit** for local development, so no real email ever leaves a dev machine.
- **Tests:** Vitest for unit and integration tests (next to the source), Playwright for end-to-end tests (`tests/e2e`).
- **CI** on GitHub Actions: lint, typecheck, unit tests, build, end-to-end tests against a Postgres service, and a dependency audit.

### Code layout
As described in `CLAUDE.md` §4. Business rules live in `src/server/domain/` as pure functions. Channels are adapters behind one interface. Adding a channel never changes campaign logic.

## Consequences

- One database to back up. The queue, sessions and data all live in Postgres.
- Self-hosters run three long-lived containers (postgres, web, worker). The migration container exits once it has run.
- Cache Components adds some rules contributors must learn: session reads go inside `<Suspense>`, and nothing secret goes into cache keys. In return we avoid a forced migration at the next Next.js major release.
- Pinning TypeScript 6.0 means a later upgrade once the lint tooling supports 7.
- Writing our own logger means we maintain about 100 lines, in exchange for redaction we fully control and no bundling issues with worker-thread transports.

## Alternatives considered

- **Redis + BullMQ** for jobs: a second stateful service for self-hosters to run and back up. Rejected.
- **Prisma:** heavier client generation and a separate engine binary in Docker images. Drizzle keeps the schema in TypeScript and the migrations in plain SQL.
- **Auth.js:** two-factor needs custom work. Better Auth ships TOTP, backup codes and rate limiting.
- **postgres.js driver:** fine, but pg-boss needs `pg` anyway. One driver is simpler.
- **pino:** fast and mature, but its transports need worker threads that conflict with Next.js bundling, and we would still write the redaction rules ourselves.
- **Cache Components off:** simpler today, but a forced migration at the next Next.js major release.
