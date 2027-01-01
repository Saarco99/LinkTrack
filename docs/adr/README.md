# Architecture Decision Records

An ADR records a decision that is hard to reverse: the stack, the data model, the tracking approach, the license. Each one says what we decided, why, and what we gave up.

| # | Title | Status |
|---|---|---|
| [0001](0001-stack-and-architecture.md) | Stack and architecture | Accepted (self-hosting context superseded by ADR-0006) |
| [0002](0002-tracking-approach.md) | Tracking approach | Accepted |
| [0003](0003-data-model.md) | Data model for the email MVP | Proposed |
| [0004](0004-license-fsl.md) | License under FSL-1.1-ALv2 | Accepted (self-hosting consequence superseded by ADR-0006) |
| [0005](0005-personal-copies-and-hosted-licence.md) | Personal copies and the hosted licence | Accepted |
| [0006](0006-hosted-only.md) | linktrack.app is the only supported way to use LinkTrack | Accepted |
| [0007](0007-listener-accounts-and-track-pool.md) | Listener accounts and a time-limited track pool | Accepted (comments, numbers and downloads changed by ADR-0008) |
| [0008](0008-pool-feed-messages-and-downloads.md) | The pool as a feed, with messages and downloads | Accepted |
| [0009](0009-notifications-on-the-phone.md) | Notifications on the phone go through the browser's company | Accepted |
| [0010](0010-artist-page.md) | A public page for each artist at /@name | Accepted |
| [0011](0011-sent-to-you.md) | "Sent to you": promos are found by the confirmed email address | Accepted |
| [0012](0012-private-pools.md) | Private pools have tables and an access rule of their own | Proposed |

## Writing a new ADR

1. Copy the structure of an existing ADR: Status, Date, Context, Decision, Consequences, Alternatives considered.
2. Use the next free number: `NNNN-short-title.md`.
3. Open it in the same PR as the change it describes, with status **Proposed**. It becomes **Accepted** when the PR is merged.
4. Never rewrite an accepted ADR. To change a decision, write a new ADR that **supersedes** the old one, and update the old one's status to "Superseded by ADR-NNNN".
