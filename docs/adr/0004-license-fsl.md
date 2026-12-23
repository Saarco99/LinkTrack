# ADR-0004: License under FSL-1.1-ALv2

- **Status:** Accepted (maintainer decision, 2026-12-22). The consequence "self-hosting for your own use stays a first-class, documented path" is superseded by [ADR-0006](0006-hosted-only.md) (2026-12-23); the licence is unchanged.
- **Date:** 2026-12-22
- **Deciders:** maintainer

## Context

On 2026-12-21 the maintainer chose AGPL-3.0-only. The AGPL lets anyone run LinkTrack as a paid service for other artists, as long as they share their changes. The maintainer runs one hosted LinkTrack at linktrack.app, with paid Pro and Max plans that fund the work, and wants to be the only one who offers LinkTrack as a service to others.

At the same time the code should stay public: artists and developers can read it, check how tracking and privacy work, fix bugs, add features and run their own copy.

Every commit so far is by the maintainer, so the license can still change without asking other contributors.

## Decision

LinkTrack is licensed under the **Functional Source License, Version 1.1, ALv2 Future License** (SPDX `FSL-1.1-ALv2`), with "Saar Cohen" as the licensor. `LICENSE` holds the official text from <https://fsl.software/> (template `FSL-1.1-ALv2.template.md` in `getsentry/fsl.software`), and `package.json` says `FSL-1.1-ALv2`.

- Anyone may use, copy, change and share the code for any purpose except a **Competing Use**: offering it to others in a commercial product or service that substitutes for LinkTrack or offers substantially similar functionality.
- Running your own copy for yourself or your own team, education, research, and professional services for someone who uses it within the license are allowed.
- Each released version also becomes available under **Apache-2.0** two years after it is released.
- Contributions come in under the same license, with a Developer Certificate of Origin sign-off (`git commit -s`), and may be used in the hosted service, including its paid plans (CONTRIBUTING.md).

## Consequences

- The project is "source available" until each version's Apache-2.0 date, not open source by the OSI definition. The README says "fair source" and explains the limit in one sentence.
- Self-hosting for your own use stays a first-class, documented path (README, docs/DEPLOY.md).
- Some contributors avoid non-OSI licenses. The two-year Apache-2.0 grant and the DCO keep the terms clear for those who do contribute.
- Separate programs shipped in the Docker image (audiowmark, LAME and their libraries) keep their own licenses; they run as separate programs and are listed in THIRD_PARTY.md.

## Alternatives considered

- **Keep AGPL-3.0-only.** Allows competing hosted services, which the maintainer does not want.
- **Business Source License 1.1.** Similar aim, but each project writes its own "additional use grant" and change date, and the default change period is four years. FSL is a fixed, shorter text.
- **FSL-1.1-MIT.** Same terms with MIT as the future license. Apache-2.0 was chosen for its explicit patent grant.
- **Closed source.** Loses the public code, outside contributions and the trust that comes from showing how listening data is handled.
