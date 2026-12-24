# Contributing to LinkTrack

Thanks for helping. LinkTrack is a tool for independent artists, and it handles unreleased music and other people's contact details. Please read the product rules in [`CLAUDE.md` §2](CLAUDE.md#2-non-negotiable-product-rules) before proposing a feature: they decide what we build.

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Before you start

- **Bugs and small fixes:** open a PR directly, or an issue first if you are unsure.
- **Features:** open an issue to discuss the idea before writing code. Anything that touches a channel, tracking, email delivery or personal data needs a short plan first, and may need an ADR (`docs/adr/`).
- **Security issues:** never in public. See [SECURITY.md](SECURITY.md).

## Development setup

You need **Node.js 26** (see `.nvmrc`), **pnpm 12** and **Docker**.

```bash
npm install -g pnpm@12                                  # Node 25+ no longer ships corepack
pnpm install
cp .env.example .env                                    # then fill in AUTH_SECRET and ENCRYPTION_KEY
docker compose -f docker-compose.dev.yml up -d          # Postgres + Mailpit + GreenMail
pnpm db:migrate
pnpm dev                                                # http://localhost:3000
pnpm worker:dev                                         # background jobs, in a second terminal
```

- If port 5432 is already in use, set `DEV_POSTGRES_PORT=5433` in `.env` and change `DATABASE_URL` to match.
- Mailpit catches SMTP mail at http://localhost:8025. GreenMail provides IMAP for reply tests. **Never send real email from development or tests.**
- `.env.example` sets `NEXT_TELEMETRY_DISABLED=1`. To opt out of Next.js telemetry for every project on your machine, run `pnpm exec next telemetry disable`.

## Checks

```bash
pnpm format       # Prettier
pnpm lint         # ESLint
pnpm typecheck    # tsc --noEmit
pnpm test         # Vitest unit tests
pnpm test:integration  # Vitest against Postgres (needs the dev Postgres; uses its own database)
pnpm test:e2e     # Playwright (needs the dev Postgres running; uses its own database)
docker build --target marks-check .  # Marks and reads real files with the programs in the web image
```

The other tests use a stand-in for audiowmark and LAME, so you don't need them installed. `docker build --target marks-check .` is the check with the real programs; run it when you change `src/server/audio/`, `tests/marks/` or the Dockerfile. `pnpm test:marks` is the same check without Docker and fails when the programs are missing.

Integration and E2E tests recreate their own databases. Use `INTEGRATION_DATABASE_URL` and `E2E_DATABASE_URL` to give them dedicated database names; never point them at your development database. The E2E suite also uses Mailpit and starts a second app instance for account-email tests. See the test-only variables in [`.env.example`](.env.example).


All checks run in CI on every pull request. A PR is ready when they pass and the checklist in the PR template is done (see also [`CLAUDE.md` §7](CLAUDE.md#7-testing-and-definition-of-done)).

### Regenerate the README screenshots

The capture spec seeds a workspace with fictional people and `example.com` addresses. It does not create media files or send email. Run it against the isolated E2E database:

```bash
CAPTURE_SCREENSHOTS=1 pnpm exec playwright test tests/e2e/screenshots.spec.ts --project=chromium
```

It writes one desktop image (1440×900) and three phone images (390×844), all viewport only and with fictional data, into `docs/screenshots/`. The Playwright config runs the E2E build and app on its test port; it does not use the development database.

## Code guidelines

The full guide is [`CLAUDE.md`](CLAUDE.md) §3–§6. The short version:

- TypeScript `strict`. No `any` without a comment that explains why.
- Business rules go in `src/server/domain/` as pure functions with tests. Routes, actions and components stay thin.
- Validate every external input with Zod. Every server entry point checks auth and workspace scope first.
- Every user-facing string goes through next-intl (`src/i18n/messages/`). Use logical CSS properties (`ms-`, `pe-`, `start-`) so right-to-left languages work. When a client component reads a new part of the messages, list it in `src/i18n/client-messages.ts`; `pnpm test` says what is missing.
- Log through `src/lib/logger.ts`, never `console.log`.
- Fixtures and seeds use fictional people and `example.com` addresses only. Never commit real personal data, secrets or audio.
- Next.js 16 differs from older versions. When in doubt, read the docs bundled in `node_modules/next/dist/docs/`.

## Using an AI coding assistant

You are welcome to use an assistant such as Claude Code, Cursor, Codex or Copilot. The same rules apply as for any other contribution:

- **The assistant follows [`CLAUDE.md`](CLAUDE.md),** just as a person would. Tools that look for [`AGENTS.md`](AGENTS.md) are pointed there.
- **You are the author.** You are responsible for every line in your pull request, and your sign-off covers it. Read and understand the change before you submit it.
- **No AI attribution** in commits, PR titles or bodies, code comments or the changelog (no `Co-Authored-By` trailers or "Generated with" lines). See [`CLAUDE.md` §8](CLAUDE.md#8-git-workflow).
- **Run the checks** in [`CLAUDE.md` §7](CLAUDE.md#7-testing-and-definition-of-done) before you open a PR, and report honestly what you did not run.
- **Issue first,** then one branch and one pull request per issue, using the PR template.

For Claude Code users, the repository's `.claude/settings.json` already turns off AI attribution and blocks force-pushes, `git commit --no-verify`, reading `.env`, `.env.local`, `.env.*.local` and `.env.production` and changing your git identity. Other tools do not read this file, so check their settings yourself.

## Database changes

Edit the schema in `src/server/db/schema/`, then run `pnpm db:generate --name <short_name>` and commit the generated SQL. Never edit a migration that has been merged. `pnpm test:integration` applies every migration to a fresh database, so it also checks that they run.

The data model is described in [ADR-0003](docs/adr/0003-data-model.md). In short: every table has `workspace_id`, references between tables include it (composite foreign keys), and integration tests (`*.int.test.ts`) check both. Data access goes through repository functions that take `workspaceId` first; each repository gets a test that a row from one workspace is invisible from another.

## Dependencies

New dependencies need a reason in the PR description. Prefer well-maintained, permissively licensed packages that are compatible with the project's license, FSL-1.1-ALv2. Avoid GPL and AGPL packages in the app itself; separate programs in the Docker image are listed in [THIRD_PARTY.md](THIRD_PARTY.md). pnpm blocks install scripts unless they are allowed in `pnpm-workspace.yaml`, and refuses versions published in the last 24 hours. Do not weaken either setting without explaining why in the PR.

## Commits and pull requests

- Branch from `main`: `feat/<scope>-<desc>`, `fix/…`, `docs/…`, `chore/…`, `test/…`, `ci/…`, `refactor/…`.
- Use [Conventional Commits](https://www.conventionalcommits.org/): `feat(campaigns): add recipient picker`. Scopes are listed in [`CLAUDE.md` §8](CLAUDE.md#8-git-workflow).
- Keep commits small, with one logical change each, and make sure each one passes the checks.
- Add a line to `CHANGELOG.md` under **Unreleased** for user-visible changes.
- PRs are squash-merged with a Conventional Commit title.

## Releases

- Every user-visible change adds a line to the `Unreleased` section of [CHANGELOG.md](CHANGELOG.md), in the same pull request.
- The maintainer cuts a release: the `Unreleased` section becomes the new version with its date, and the commit gets a tag such as `v1.2.0`.
- Versions follow [Semantic Versioning](https://semver.org): a change that whoever runs a copy, linktrack.app included, must act on (a breaking change) raises the first number, a new feature the second, a fix the third.
- Each release on GitHub carries the changelog section as its notes.

## License and sign-off

LinkTrack is licensed under the [Functional Source License 1.1, Apache 2.0 future license](LICENSE) (FSL-1.1-ALv2). Contributions are accepted under the project licence, and they may be used in the hosted service at linktrack.app, including its paid plans.

Sign off every commit to confirm the [Developer Certificate of Origin](https://developercertificate.org): that you wrote the change, or have the right to submit it under the project licence. `git commit -s` adds the line for you:

```
Signed-off-by: Your Name <you@example.com>
```

Use your real name and an address you can be reached at. A PR with commits that are not signed off cannot be merged.
