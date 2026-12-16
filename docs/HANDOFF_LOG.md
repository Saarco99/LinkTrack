# Handoff log

## 2026-12-16 — Auth account emails

- Merged instance mailer, email confirmation, password reset and auth rate limits.
- Regenerated the colliding auth migration as `0007_auth_verification`; SQL matches the original.
- Tests: lint, typecheck, 1,038 unit tests, 168 integration tests and 34 E2E tests passed.
- Not verified: delivery through an external production SMTP provider.
- Open questions: none for this task.

## 2026-12-16 — GitHub-ready documentation

- Rewrote the README around the features that exist, self-hosting and local setup, architecture, privacy and roadmap. Added four desktop screenshots and one iPhone 13 viewport screenshot from fictional E2E fixtures.
- Added the docs index and maintainer open-questions list; clarified contributor setup, test-only environment variables, security reporting and the undecided license. Removed the unapproved package license metadata.
- Tests: screenshot capture passed; `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, 1,038 unit tests, 168 integration tests, and 34 E2E tests passed. The screenshot-only spec is intentionally skipped in the regular E2E run and passed separately.
- Not verified: physical-device rendering; a live CI badge or public security report path, because the repository is not published.
- Open questions: license, Code of Conduct contact, repository URL, hosted mail provider and a pre-publication security reporting channel.
