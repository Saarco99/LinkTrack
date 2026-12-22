# ADR-0005: Personal copies and the hosted licence

- **Status:** Accepted (maintainer decision, 2026-12-22) (maintainer approved the design, 2026-12-22)
- **Date:** 2026-12-22
- **Deciders:** maintainer

## Context

The code is public under FSL-1.1-ALv2 (ADR-0004) and anyone may run it. The FSL forbids a competing service, but a label, manager or agency running one free copy for all its artists or customers is probably allowed by it. The maintainer wants linktrack.app to be the place where teams and companies get LinkTrack for many people, while one artist running a copy for themselves stays welcome with everything in Basic.

## Decision

- A copy without a valid licence is a **personal copy**: sign-up stays open only until it has one account (email and Google), and every account gets everything in Basic. `PLANS_ENABLED` and Polar are ignored, the plans pages and plan grants are hidden, and the Pro and Max editors say the extra is available on linktrack.app. Storage stays `STORAGE_LIMIT_MB`.
- A **licence** is a token in `LINKTRACK_LICENCE`: `base64url(JSON payload).base64url(Ed25519 signature)`. The payload holds `v: 1`, `licensee`, `host`, `issuedAt`, `expiresAt` (or null), `maxAccounts` (or null) and `features` (`accounts`, `plans`). It is valid only when `host` is the host name of `APP_URL`, so a copied token is useless elsewhere. With one, the copy behaves as before, with `maxAccounts` closing sign-up when set.
- The public key is a constant in `src/server/licence/keys.ts`. The private key is made with `pnpm licence:keygen` and stays on the maintainer's computer, never on a server, in the repository, the image or a log. `pnpm licence:sign` makes tokens. Neither reads `.env`.
- The signature is checked once per process; the end date on every check, so an ended licence counts without a restart. A missing or invalid licence never crashes the app: it logs one warning (without the token) and shows a Licence line on the admin health screen.
- A test key pair is committed for the tests. Its public key counts only in a **build made for the tests** whose `APP_URL` is `localhost` or `127.0.0.1`. The address alone is not enough (a copy can keep `APP_URL=http://localhost` behind a proxy), so the flag, `LINKTRACK_TEST_BUILD=1`, is fixed when the code is built: `next.config.ts` inlines it from `next build`, which the e2e harness and CI's e2e job run with it, and the worker bundle inlines it empty. The Dockerfile and a plain `pnpm build` make normal builds, and setting the flag when starting one changes nothing. Code run from source (Vitest, tsx, `next dev`) reads it at run time.
- Nothing is deleted or locked: accounts that already exist on a copy keep signing in by any method, and stored plan grants and subscriptions are kept but ignored until a licence brings them back.

## Consequences

- Self-hosters with several accounts lose new sign-ups and the Pro and Max extras after updating (a breaking change, in CHANGELOG). Basic stays whole.
- linktrack.app must have `LINKTRACK_LICENCE` in its `.env` before it runs this version, or sign-up closes and paid extras hide until the line is added and the app restarts (docs/DEPLOY.md).
- This is a soft lock: the code is public and the FSL lets people change their own copy. Faking a licence takes a code change or a copy built as a test build, not a setting in `.env`.
- No copy ever contacts linktrack.app or sends data to the maintainer.
- The format allows selling licences to companies later (licensee, host, account limit, end date).

## Alternatives considered

- **A plain setting** (`HOSTED=true`): anyone reading the docs could set it, so no real limit.
- **A check-in with linktrack.app**: sends data about other people's copies to the maintainer and breaks them when the site is down.
