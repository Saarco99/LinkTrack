# Handoff log

## 2026-12-16 — Auth account emails

- Merged instance mailer, email confirmation, password reset and auth rate limits.
- Regenerated the colliding auth migration as `0007_auth_verification`; SQL matches the original.
- Tests: lint, typecheck, 1,038 unit tests, 168 integration tests and 34 E2E tests passed.
- Not verified: delivery through an external production SMTP provider.
- Open questions: none for this task.
