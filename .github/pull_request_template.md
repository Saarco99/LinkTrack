## Summary

<!-- What does this PR change? One or two sentences. -->

## Why

<!-- The problem or issue this solves. Link it: Refs #123 -->

## Screenshots

<!-- For UI changes: before and after, including one error state. Delete if not UI. -->

## How it was tested

<!-- Commands you ran and what you checked by hand. Say what you did not test. -->

## Migration notes

<!-- New migrations, env variables or manual steps for the linktrack.app server. "None" is fine. -->

## New dependencies

<!-- Each new package and why we need it. "None" is fine. -->

## Checklist

- [ ] `pnpm lint && pnpm typecheck && pnpm test` pass
- [ ] New logic has tests
- [ ] UI changes checked in the browser (happy path and one error state)
- [ ] Migrations generated and committed, and `pnpm db:migrate` works on a fresh database
- [ ] Docs updated where behaviour changed (README, `.env.example`, `CLAUDE.md` §5, `docs/PROJECT_CONTEXT.md`)
- [ ] `CHANGELOG.md` updated under **Unreleased**
- [ ] No secrets, real personal data or audio files in the diff
- [ ] Touches auth, listening pages, tracking or secrets? Went through the security checklist in `CLAUDE.md` §10
