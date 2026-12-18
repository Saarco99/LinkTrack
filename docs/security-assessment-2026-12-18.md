# Security Assessment: LinkTrack Production Website

**Target:** <https://link-track.duckdns.org/>  
**Assessment date:** 2026-12-18  
**Assessment type:** Authorized, unauthenticated, low-impact external review with read-only source review  
**Overall result:** No confirmed exploitable vulnerability identified in the limited scope. Two low-severity browser-hardening gaps were observed.

## Executive summary

The website served its public landing, sign-in, and sign-up pages over HTTPS with a certificate accepted by the system trust store. Plain HTTP requests to the landing and sign-in paths returned permanent redirects to HTTPS. The sign-in and sign-up responses were marked `no-store`.

The sampled HTTPS responses did not include HSTS or several common browser security headers. These omissions are defense-in-depth gaps, not proof of an exploitable vulnerability. No authenticated actions, account changes, or exploit attempts were performed.

A separate read-only review of the LinkTrack source found no confirmed source-level vulnerability. It identified deployment settings that could not be verified from the public responses: the production app URL should be HTTPS, and the web app's internal port should not be exposed directly to the internet.

## Findings

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| 1 | ⚪ LOW | Live host: `link-track.duckdns.org` | N/A — `GET /`, `/sign-in`, `/sign-up` | `Strict-Transport-Security` was absent from sampled HTTPS responses. HTTP currently redirects with status 308, but browsers do not receive a persistent HTTPS-only policy. This is a hardening gap; no downgrade attack was attempted. | 10/10 |
| 2 | ⚪ LOW | Live host: `link-track.duckdns.org` | N/A — `GET /`, `/sign-in`, `/sign-up` | Sampled responses lacked `Content-Security-Policy`, `X-Content-Type-Options`, `Referrer-Policy`, and an explicit framing restriction. These headers can limit the impact of separate injection, MIME-sniffing, referrer, or framing issues; none of those issues was demonstrated. | 10/10 |

### Finding 1: HSTS is not set

**Evidence:** The HTTPS responses for `/`, `/sign-in`, and `/sign-up` did not contain `Strict-Transport-Security`. Plain HTTP requests to `/` and `/sign-in` returned `308` redirects to their HTTPS URLs.

**Risk:** A browser that has not previously learned an HTTPS-only policy may be more exposed to network downgrade or SSL-stripping attempts. The observed HTTP redirect is a positive control, but it does not replace HSTS.

**Recommendation:** Add an HSTS policy at the HTTPS reverse proxy after confirming that the domain is intended to remain HTTPS-only. Start with a suitable `max-age`; add `includeSubDomains` only after confirming all relevant subdomains support HTTPS. Do not opt into browser preload without a deliberate operational decision.

### Finding 2: Common browser hardening headers are absent

**Evidence:** The sampled HTML responses did not include a Content Security Policy, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, or an explicit anti-framing policy.

**Risk:** These headers are defense in depth. Their absence does not itself demonstrate XSS, MIME confusion, sensitive referrer leakage, or clickjacking, and no such exploit was tested.

**Recommendation:** Configure route-appropriate headers at the application or reverse-proxy layer. Roll out CSP in report-only mode first and account for the app's required scripts, styles, audio, and embeds before enforcing it. Choose a referrer policy that does not expose recipient listening tokens, and prevent framing unless a documented product flow requires it.

## Deployment checks not verifiable externally

The source review raised two conditional checks; neither could be confirmed from public page responses:

1. Confirm production sets `APP_URL=https://link-track.duckdns.org`. The app uses this setting when deciding whether auth cookies receive the `Secure` attribute (`src/lib/env.ts` and `src/server/auth/auth.ts`).
2. Confirm production uses the server deployment overlay and that the app's internal port 3000 is not publicly reachable. The repository's default Compose configuration publishes that port, while the production overlay is intended to route traffic through Caddy (`docker-compose.yml`, `deploy/docker-compose.server.yml`, `scripts/server/common.sh`).

The public response showed `Via: 1.1 Caddy`, and HTTP requests redirected to HTTPS, but this does not prove that the internal port is unreachable or reveal the configured `APP_URL`.

## Positive observations

- HTTPS requests completed with certificate verification successful.
- HTTP requests to `/` and `/sign-in` returned `308` redirects to HTTPS.
- `/sign-in` and `/sign-up` returned `Cache-Control: private, no-cache, no-store, max-age=0, must-revalidate`.
- The landing page returned only public marketing content; its shared-cache response did not expose user-specific data.

## Scope and limitations

The public paths requested were `/`, `/sign-in`, `/sign-up`, and `/.well-known/security.txt`; HTTP redirect behavior was checked for `/` and `/sign-in`. Requests were ordinary unauthenticated GETs. The security review also inspected the local application source read-only.

No sign-up, sign-in, password reset, form submission, authenticated testing, account or recipient data access, token testing, file upload, scanning, fuzzing, exploitation, load testing, or SMTP/IMAP testing was performed. Recipient listening pages and their token-specific behavior were not assessed.

`/.well-known/security.txt` returned 404. This is informational rather than a vulnerability; publishing a security contact is optional but useful for coordinated disclosure.

## Isolated local verification

To avoid further production requests, the committed source revision `41311f3` was run in a separate worktree with a newly created local-only database and test-only secrets. The existing checkout's uncommitted changes were not included or modified. The dev server was bound to `127.0.0.1:3210`; no SMTP settings were configured.

- `GET /`, `/sign-in`, and `/sign-up`: `200`, `Cache-Control: no-store`.
- Unauthenticated `GET /campaigns` and `/contacts`: `307` to `/sign-in`.
- `GET /api/auth/get-session`: `200` with `null`, `Cache-Control: no-store`.
- The local development responses did not include HSTS or CSP. This confirms dev-server behavior only; it does not replace checking the production proxy.
- `pnpm test`: passed, 85 test files and 1,312 tests.
- `pnpm test:integration`: blocked before running tests because the test harness requires a database name ending in `_test`; no such database was used and no test data was reset.

This local check was unauthenticated and non-destructive. It did not test account workflows, workspace separation with seeded users, recipient tokens, payloads, or exploit scenarios. It is not a full penetration test and does not establish that the site is free of vulnerabilities.
