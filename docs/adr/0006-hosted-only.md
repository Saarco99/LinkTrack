# ADR-0006: linktrack.app is the only supported way to use LinkTrack

- **Status:** Accepted (maintainer decision, 2026-12-23)
- **Date:** 2026-12-23
- **Deciders:** maintainer
- **Supersedes:** the self-hosting parts of ADR-0001 (Context) and ADR-0004 (Consequences)

## Context

LinkTrack started as a self-hosted app (ADR-0001), and ADR-0004 kept "self-hosting for your own use" as a first-class, documented path. Since then the maintainer runs linktrack.app, with free and paid plans, and most artists who use LinkTrack are not technical. Self-hosting causes them real problems:

- **Without a public web address, nobody else can open the links.** On a personal computer every listening link is `http://localhost:3000/l/...`, which only opens on that computer. An artist can send a whole campaign of links that don't work. The app warns about this only inside the email health check (`host_over_https` in `deliverability.ts`), not on the send screen.
- **Free addresses land in spam.** `sslip.io`-style names work for a test, but spam filters distrust them. A real domain costs money and needs DNS setup.
- **Security work moves to the artist:** HTTPS certificates; updates and security patches, which ship often (12 dependency updates in one pull request, #31); nightly and off-site backups; keeping `ENCRYPTION_KEY` and `AUTH_SECRET` safe; the server firewall and two-step sign-in. A missed update or a lost key exposes unreleased audio and contacts' personal data (CLAUDE.md §2, rules 3 and 4).
- **Support cost.** The quick-start scripts for macOS, Linux and Windows, the installer, backups, restore and move-domain scripts all need upkeep for very few users.

linktrack.app already handles all of this: HTTPS, updates, nightly backups (with an encrypted off-site copy when it is configured) and health checks.

## Decision

- LinkTrack is offered as **one product: the website at linktrack.app**, with free and paid plans. The README points artists there and explains why in a few short points.
- The code stays public on GitHub under **FSL-1.1-ALv2** (ADR-0004), so people can read it, check how tracking and privacy work, and contribute. Anyone may still run it for their own use under the licence, but running your own copy is **no longer a supported product**: no setup guide for the public and no help with someone else's server.
- The personal-computer path is removed: `scripts/quickstart.sh`, `scripts/quickstart.ps1`, their test and the "On your own computer" docs.
- What runs linktrack.app stays: `scripts/server/*`, `docker-compose.yml`, `deploy/` and their tests. The live server is a clone of this repository and updates with `scripts/server/update.sh`. `docs/DEPLOY.md` becomes the maintainer's guide to how linktrack.app is deployed.
- The personal-copy limits from ADR-0005 stay in the code as the licence fallback: a copy without a licence keeps one account and everything in Basic.
- Local development (`docker-compose.dev.yml`, `pnpm dev`) is unchanged; contributors still run LinkTrack from source.
- Every domain table keeps its `workspaceId`, and the data model stays multi-tenant (CLAUDE.md §4).

## Consequences

- Artists get one clear way in, and nobody sends links that only open on their own computer.
- The security work (patches, backups, keys, HTTPS) is done once, by the maintainer, for everyone.
- People who ran their own copy keep a working copy, but get no new setup help. Existing copies are not changed by this decision.
- Fewer scripts to maintain: the quick-start scripts and their test are gone, and the CI "Server scripts" job checks only what runs linktrack.app.
- LinkTrack depends on one hosted site. If the maintainer stops running it, the code and the server scripts are still public, and each version becomes Apache-2.0 two years after release (ADR-0004).
- Some technical users wanted a self-hosted tool; they may look elsewhere or run a copy without support.

## Alternatives considered

- **Keep self-hosting supported.** Leaves the problems above with artists who cannot solve them, and keeps the upkeep.
- **Keep the server installer for the public, remove only the personal-computer path.** Still needs a domain, a server and security work from the artist, and support for every provider.
- **Make the repository private.** Loses outside contributions and the trust that comes from showing how listening data is handled.
