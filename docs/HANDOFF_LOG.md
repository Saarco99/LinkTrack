# Handoff log

## 2026-12-16 — Pixel waveform detail

- Increased newly computed waveform envelopes from 800 to 4,096 samples, kept compatibility with existing 800-sample uploads, and rendered finer bars with a gentle quiet-amplitude boost.
- Added unit coverage for legacy/current waveform payloads and quiet-level rendering; updated the WAV upload E2E assertion for the denser envelope.
- Tests: `pnpm lint`, `pnpm typecheck`, `pnpm test` (1,086 passed), `pnpm test:integration` (182 passed), `pnpm test:e2e` (38 passed; 2 opt-in screenshot specs skipped), `pnpm format:check`, and `git diff --check`.
- The upload E2E also verifies varied rendered bar heights for a pulsing WAV at desktop and 390px mobile widths.
- Existing 800-sample waveforms use the improved renderer but are not recalculated; replacing the upload generates the higher-resolution envelope.
- Not verified: physical-device rendering.
- Open questions: none.

## 2026-12-16 — Follow-up drafts

- Added one unapproved follow-up draft per unopened, unreplied, still-contactable message after seven days. The artist can choose a later creation time in the workspace time zone; the five-minute worker sweep never approves or sends drafts.
- Added review controls, translated copy, schema migration `0010_follow_up_drafts`, and coverage for suppression, workspace scoping, idempotency, assisted channels, schedule validation, campaign counts and reports.
- Tests: `pnpm lint`, `pnpm typecheck`, `pnpm test` (1,086 passed), `pnpm test:integration` (182 passed), `pnpm test:e2e` (38 passed; 2 opt-in screenshot specs skipped), `pnpm format:check`, and `git diff --check`.
- The campaign E2E flow verifies the picker at 390×844 CSS pixels; the integration suite applied migrations to its isolated database.
- Not verified: physical-device rendering. No external email was sent; the worker creates drafts only.
- Open questions: none.

## 2026-12-16 — Campaign report

- Added a first-party sent/opened/played/completed/feedback/reply funnel to campaign review and an authenticated, workspace-scoped CSV export of recipient outcomes. CSV export omits email addresses and neutralizes spreadsheet formulas.
- Added pure funnel and CSV tests, a workspace-scoped repository integration test, and an E2E report/download flow. Stabilized an existing sending test to assert the transition chain independently of injected-clock timestamps.
- Tests: `pnpm lint`, `pnpm typecheck`, `pnpm test` (1,078 passed), `pnpm test:integration` (180 passed), `pnpm test:e2e` (38 passed; 2 opt-in screenshot specs skipped), `pnpm format:check`, and `git diff --check`.
- Not verified: physical-device rendering or a campaign report using live-provider data.
- Open questions: none.

## 2026-12-16 — Daily digest

- Added the workspace-scoped daily digest preference (off by default), previous-UTC-day activity counts, plain-text instance-mail composition, and a 09:00 UTC pg-boss schedule registered only when the instance mailer is configured.
- Added the opt-in control to Email settings, tests for the UTC window, job, mail composition and workspace-scoped queries, plus documentation for the instance mailer's expanded role.
- Tests: `pnpm lint`, `pnpm typecheck`, `pnpm test` (1,075 passed), `pnpm test:integration` (179 passed), `pnpm test:e2e` (37 passed; 2 opt-in screenshot specs skipped), `pnpm format:check`, and `git diff --check`.
- Not verified: daily digest delivery through a live SMTP provider or physical-device rendering.
- Open questions: the hosted instance's mail provider remains undecided.

## 2026-12-16 — Send your first track

- Replaced the generic Home checklist with a five-step first-send guide for adding a track, connecting email, adding a contact, writing a message, and reviewing/approving it. Each step links to its next action and checks workspace data; the guide hides after the first sent message.
- Campaign `{{artist}}` rendering now falls back to the workspace owner's account name if no artist profile has been saved.
- Added workspace-scoped repository and browser coverage, including the guide's mobile viewport; refreshed and reviewed the Home screenshot.
- Tests: `pnpm lint`, `pnpm typecheck`, `pnpm test` (1,066 passed), `pnpm test:integration` (178 passed), `pnpm test:e2e` (37 passed; 2 opt-in screenshot specs skipped), `pnpm format:check`, and the opt-in README screenshot capture (1 passed).
- Not verified: physical-device rendering.
- Open questions: none.

## 2026-12-16 — Inbox check

- Added the pure deliverability rules engine and translated Inbox check panels to campaign composition and review, including live findings, subject fixes and plain-language guidance.
- Added the account-level one-click unsubscribe header setting (off by default) and workspace opt-out wording. Campaign emails keep the visible opt-out link regardless of header choice; generated migration `0008_inbox_deliverability` adds the settings.
- Added custom-domain SPF, DKIM and DMARC DNS checks, the email-settings controls and `/help/inbox-placement`. Updated the README, changelog and project context; Gmail Promotions placement remains undocumented/unreliable via IMAP and is recorded as an open question.
- Captured and reviewed four fictional desktop screenshots and an iPhone 13 viewport screenshot. The screenshot fixture now seeds contacts only once.
- Tests: `pnpm lint`, `pnpm typecheck`, `pnpm test` (1,066 passed), `pnpm test:integration` (177 passed), `pnpm test:e2e` (36 passed; 2 opt-in capture specs skipped), `pnpm format:check`, and the opt-in Inbox screenshot capture (1 passed).
- Not verified: physical-device rendering or delivery through a live external SMTP provider. Gmail Promotions-tab placement is not reliably exposed by the current IMAP flow.
- Open questions: none beyond the provider-placement limitation already recorded in `docs/OPEN_QUESTIONS.md`.

## 2026-12-16 — Sent section

- Added the Sent navigation item and a 50-message paginated list across campaigns, with workspace-scoped delivery, listening, download, feedback and reply data; state, campaign, track and result filters; outcome-rate tiles; daily-cap headroom; and auto-refresh while sending is active.
- Added plain-language failure details and the existing "It's in my Sent folder" / "Back to draft" actions. Home now links to its five latest outcomes, and contact pages include a newest-first timeline of message transitions, listening milestones, feedback and replies.
- Tests: lint, typecheck, 1,043 unit tests, 172 integration tests and 36 E2E tests passed. The two opt-in screenshot specs were skipped by the full E2E run.
- Not verified: physical-device rendering or live-provider data beyond isolated test mail.
- Open questions: none for this task.

## 2026-12-16 — Floating mini player

- Added one app-wide audio player with an inline controller and fixed neon-purple dock, queue navigation, seeking, volume and mute persistence. The recipient listening page remains standalone.
- Added queue boundary unit tests and an E2E flow for playback across navigation, controls, persistence and the recipient page. Scoped the existing audio E2E checks to the inline player now that both controls are present.
- Tests: `pnpm lint`, `pnpm typecheck`, 1,041 unit tests, 168 integration tests, and 35 E2E tests passed (2 opt-in screenshot tests skipped). The opt-in desktop and iPhone 13 mini-player capture tests passed separately; both screenshots were visually checked.
- Not verified: physical-device rendering.
- Open questions: none for this task.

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
