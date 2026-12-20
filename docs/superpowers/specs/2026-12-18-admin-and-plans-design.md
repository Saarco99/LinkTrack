# Admin area and paid plans: design

Date: 2026-12-18. Status: approved by the maintainer (2026-12-18), with the additions in 5.1, 5.2 and 6.1a.

## 1. Intent

The maintainer runs one hosted LinkTrack that artists sign up to
(PROJECT_CONTEXT §10.1a item 2). They want to:

1. **Run the site from one admin area:** see how it is doing, manage
   accounts, give plans away, suspend abusers, see sales.
2. **Charge for plans:** Basic, Pro and Max, where higher plans get more of
   what costs money to provide (storage first) and extra features later.

Paid contact lists (selling curated label lists, with the addresses hidden
from the artist) were discussed in the same conversation and are **a
separate, later project**. They need the maintainer's own domain and a
sending service first. Section 9 records what was agreed so it is not lost.

## 2. Goals

1. A platform admin can open `/admin` and see: overview numbers, users,
   subscriptions and purchases, and an audit log.
2. Every workspace is on a plan. On the hosted instance a plan is bought,
   changed and cancelled through a hosted checkout; nobody types card
   details into LinkTrack.
3. The plan's storage limit replaces the single `STORAGE_LIMIT_MB` limit on
   the hosted instance.
4. Self-hosted copies keep working with no billing at all and every feature
   unlocked.

## 3. Non-goals (this project)

1. Paid contact lists and list credits (section 9).
2. Plan features that do not exist yet: custom colours/logo on listening
   pages, team seats, AI drafts. Each arrives as its own project and is gated
   by plan when it lands. Their limits are defined now (section 6) so the
   entitlement shape does not change later.
3. Admin editing of plan limits or prices from the UI (see 6.4).
4. Moving uploads off the server disk (object storage).

## 4. Anti-goals: failure even if it works

1. **The admin can read artists' private data.** The admin sees counts and
   account facts (email, plan, storage used, created, last sign-in, suspended).
   Never contacts, messages, tracks, audio, replies or listening events of a
   workspace. **No "log in as user" (impersonation).**
2. **Paying buys more sending.** Sending pace and daily caps are the same on
   every plan (CLAUDE.md rule 6). Plans never raise them.
3. **Downgrading or a failed payment deletes data.** It never does. Over the
   limit means new uploads are refused until the workspace is back under it.
4. **Self-hosters hit a paywall.** With billing off, nothing is locked.
5. **Card data touches our server.** Checkout and the billing portal are
   hosted by the payment company.
6. **A webhook replayed twice changes state twice.** Webhook handling is
   idempotent.

## 5. Admin area

### 5.1 Who is an admin

- Use Better Auth's `admin` plugin for the user `role` and `banned` fields
  (it already integrates with sessions, so a banned user cannot sign in).
  **Impersonation must be disabled**, and every plugin endpoint the admin
  area does not use (set role, create user, set password and the like) is
  blocked, so an admin session can do only what the `/admin` screens offer.
- The admin role is granted only from the server command line, mirroring
  `pnpm auth:reset-password`:
  `pnpm admin:grant <email>` and `pnpm admin:grant <email> --revoke`, plus
  the Docker form `docker compose run --rm migrate node dist/admin-grant.cjs <email>`.
  No UI can grant the admin role, so a stolen admin session cannot create
  more admins.
- `/admin` requires: signed in, role `admin`, and **two-factor sign-in turned
  on**. An admin without 2FA sees one screen telling them to turn it on.
  Everyone else gets a plain 404 (do not reveal that the area exists).
- **No separate admin sign-in page** (maintainer decision). Admins sign in
  on the normal sign-in page; an "Admin" link appears in the app menu only
  for them.
- Admin is a platform role, separate from `workspace_member.role`.

### 5.2 Screens

All copy through next-intl, same dark pixel style, usable on a phone.

1. **Overview:** sign-ups (7 and 30 days), active workspaces (signed in or
   sent in the last 30 days), paying workspaces per plan, monthly recurring
   income (from the subscription table, not from the provider API), emails
   sent today and 7 days, bounce rate and spam-complaint signals across the
   site, disk used by uploads vs free disk on the server, failed background
   jobs in the last 24 h.
2. **System health** (maintainer asked for stats and health "and other if
   needed"): one screen, each line green / amber / red with the number:
   - database reachable, its size, and the newest applied migration;
   - worker alive (last heartbeat), jobs waiting, jobs failed in 24 h;
   - disk: uploads total, free space, warning at 80% used;
   - audio served this month (bytes streamed and downloaded, from the
     listening routes), in total and the top 5 workspaces, because this is
     the biggest running cost (6.1a);
   - email: sends, bounces and complaint signals in 24 h and 7 days, mail
     accounts currently failing to connect;
   - last backup time, when the server's backup folder is visible to the
     app (env path, optional; hidden otherwise);
   - app version (git commit) and uptime.
   Counts only; no artist content.
3. **Users:** search by email or name. Per account: email, created, last
   sign-in, 2FA on/off, workspace(s), plan and where it came from (paid,
   given by admin, free), storage used / limit, suspended.
   Actions:
   - **Give a plan** (Pro or Max) until a date or with no end date, with a
     required note (e.g. "beta tester").
   - **Remove a given plan.**
   - **Suspend / unsuspend**, with a required reason.
   - **Sign out everywhere.**
4. **Billing:** subscriptions (status, plan, renews/ends on), recent payments
   and refunds as reported by the provider's webhooks. Refunds are done in
   the provider's dashboard (link out); LinkTrack shows the result.
5. **Audit log:** every admin action and every admin sign-in to `/admin`,
   newest first, filterable by admin and by target.

### 5.3 Suspension

Suspended account: cannot sign in, sessions revoked, queued email sends for
its workspace are paused (not failed, not deleted). A paid subscription is
set to cancel at the end of the current period, so the card is not charged
again; refunds stay a manual decision in the provider's dashboard. This
needs a `cancelAtPeriodEnd(subscription)` call on the `BillingProvider`.
Suspend happens in this order: ban and revoke sessions, pause sends, then the
provider call; if the provider call fails, the suspension stands, the audit
entry records the failure, and the Users screen shows "billing not stopped,
retry". *(Maintainer's call recorded by the designer; unsuspending does not
restart billing, the artist subscribes again.)* Listening pages it
already sent keep working, so recipients are not affected. Unsuspend resumes
the queue. *(Builder's call how pausing is implemented, as long as a paused
send can never deliver while suspended and is not lost.)*

### 5.4 Audit log

Table `admin_audit_event`: id, actor user id, action (enum), target type,
target id, reason/note, small details object (ids and plan names only, never
secrets, tokens, email bodies or audio URLs), created at.
Append-only: the app has no update or delete path, and a database trigger
rejects UPDATE and DELETE. This is a platform table, so it has no
`workspaceId`; that is the one stated exception to the multi-tenancy rule.

## 6. Plans

### 6.1 Plans and limits (prices set by the maintainer in the provider)

| Entitlement | Basic | Pro | Max |
|---|---|---|---|
| Upload storage | 1 GB | 10 GB | 50 GB |
| Paid-list credits per month (later) | 0 | 1 | 3 |
| Listening page colours/logo (later) | no | yes | yes |
| Team seats (later) | 1 | 1 | 3 |

Approved prices: Pro $7/month, Max $19/month, yearly = 10 months (the
maintainer approved them on condition that they make a profit; see 6.1a). Prices
live only in the payment provider; LinkTrack shows what the provider returns
or a configured display string, never a hard-coded price in code.

### 6.1a Cost check (approximate, December 2026; recheck before launch)

Worst case per paying workspace per month, assuming its storage is full.
Unit costs: Google Cloud balanced disk about $0.10 per GB a month (disk is
paid for as provisioned), internet traffic about $0.12 per GB, Stripe about
2.9% + $0.30, plus about 1.5% for cards from abroad and 3.5% if Stripe is
the legal seller (Managed Payments).

| | Pro $7 | Max $19 |
|---|---|---|
| Payment fees (7.9% + $0.30) | $0.85 | $1.80 |
| Disk, plan storage full | $1.00 (10 GB) | $5.00 (50 GB) |
| Audio streamed (assumed 10 / 30 GB) | $1.20 | $3.60 |
| **Cost** | **$3.05** | **$10.40** |
| **Profit** | **$3.95 (56%)** | **$8.60 (45%)** |

- A Basic workspace costs about $0.35 a month (1 GB disk, about 2 GB
  streamed).
- Fixed cost: the server, about $15–25 a month. About 7 Pro workspaces
  cover it. Every 10 Basic workspaces cost about the profit of one Pro.
- Most workspaces will not fill their storage, so real margins are higher.
  The risk is streaming: uploaded WAV files are large, so a busy workspace
  that sends WAVs can stream far more than 30 GB. The health screen's "audio
  served" line exists to catch this early. If it becomes a problem, the
  follow-up is serving a compressed copy for streaming (not in scope).

The pricing and billing screens show **only entitlements that are live**.
At launch that is storage; the others appear as their features ship.

### 6.2 Entitlements in code

- `src/server/domain/plans.ts`: the plan ids (`free`, `pro`, `max`) and a
  pure `entitlementsFor(plan)` returning the table above. Unit-tested.
- `resolvePlan(...)`, pure: given billing on/off, the workspace's
  subscription row (status, period end) and any admin-given plan, return the
  effective plan:
  1. Billing off (self-hosted) → `unlimited`: everything unlocked; storage
     limit still comes from `STORAGE_LIMIT_MB` as today.
  2. Admin-given plan that has not ended → that plan.
  3. Subscription `active` or `trialing`, or `past_due` within a 7-day grace
     after period end → its plan.
  4. Otherwise → `free`.
  The higher of 2 and 3 wins.
- `workspaceStorageLimit()` in `services/track-audio.ts` becomes
  per-workspace (`workspaceStorageLimit(workspaceId)`) and reads the
  effective plan. The existing locked recheck in `replaceTrackAudio` stays.

### 6.3 Data model

Table `workspace_subscription` (one row per workspace, created lazily):
workspace id (pk), plan, status (`active`, `trialing`, `past_due`,
`canceled`, `incomplete`), provider, provider customer id, provider
subscription id, current period end, cancel at period end, updated at.

Table `workspace_plan_grant` (admin-given plans): workspace id, plan, ends at
(nullable), note, granted by, created at, revoked at.

Table `billing_event`: provider, provider event id (unique), type, received
at, processed at. Used to make webhook handling idempotent; no payload copy
beyond what is needed for the Billing screen (amount, currency, status).

### 6.4 Plan limits are code, not admin-editable

> **Replaced on 2026-12-20 by the maintainer:** names, storage and prices are
> set under Admin, Plans, with a preview, a confirmation and a log entry. The
> values in code are the defaults. This also changes non-goal 3 in section 3
> and, until payments exist, "prices live only in the payment provider" in 6.1.
> When a provider is added, its price ids go in `plan_setting`, next to the
> amounts. The unused limits for credits, branding and seats left the code; a
> benefit returns when the app enforces it. Paid-list credits are off the plans
> because contact data is never sold; section 9 needs a new decision.

The original decision was:

A limit change is a code change with a test, so it is reviewed and the same
on every instance. The admin's lever for a single artist is "give a plan".

### 6.5 Payment provider

> **Changed 2026-12-20:** the first adapter is **Polar**, not Stripe, because
> Stripe does not take sellers in the maintainer's country. Product ids and the
> webhook secret are made from the admin area and kept in `billing_connection`,
> not in env. Current facts: `docs/PROJECT_CONTEXT.md` §3.7. The text below is
> the plan from before that.

**Lemon Squeezy is not an option:** it closed to new sellers on
2026-11-16 and stops processing on 2027-03-31.

- A `BillingProvider` interface (like channel adapters): create checkout
  session, open billing portal, verify and parse a webhook into a typed
  event. Campaign and storage logic never import a provider.
- **First adapter: Stripe**, using only hosted Checkout, the hosted Customer
  Portal and webhooks. That is the integration Stripe Managed Payments
  requires, so the maintainer can choose Stripe as the legal seller (Managed
  Payments, Stripe collects sales tax/VAT; about 3.5% on top of card fees,
  only for sellers in supported countries) or plain Stripe (cheaper, taxes
  are the maintainer's job) without a code change.
- **Paddle** can be a second adapter later if the maintainer's country is not
  eligible for Managed Payments.
- Billing is **off unless** the provider's env vars are set
  (`BILLING_PROVIDER=stripe`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`,
  one price id per plan and interval). Documented in `.env.example`, the
  docker-compose `x-app-env` anchor and DEPLOY.md. Using a payment company
  sends the buyer's email and workspace id to it; record that in
  PROJECT_CONTEXT §7.
- Webhook route `src/app/api/billing/webhook/route.ts`: verify the
  signature, dedupe on provider event id, update `workspace_subscription`,
  return 2xx fast. Unknown event types are acknowledged and ignored.

### 6.6 Artist screens

- **Settings → Plan:** current plan, storage used/limit, renews or ends on,
  "Upgrade" (to Checkout) and "Manage billing" (to the portal). With billing
  off this page says everything is unlocked on this server.
- **Public pricing page** (`/pricing`) linked from sign-up and the landing
  page when billing is on; absent (404) when off.
- The upload screen's existing "{used} of your {limit} used" line gains an
  "Upgrade" link when the limit is plan-based.

### 6.7 Legal pages

Taking money needs Terms, Privacy and Refund pages. Their text is stored in
the database and edited in the admin area (no rebuild on Docker), starting
from drafted templates, and served at `/terms`, `/privacy`, `/refunds`,
linked from sign-up, the pricing page and checkout. The maintainer must
approve the text; it is not legal advice. **Gate:** until an admin has
published all three pages, the pricing page and every Upgrade button stay
hidden even with billing env set, and the admin overview says why. Each
publish is an audit event.

## 7. Constraints

- CLAUDE.md rules all apply: auth and scope checks first in every action and
  route, Zod at every boundary, no PII or tokens in logs, next-intl for copy,
  migrations committed, tests for new logic.
- **Existing accounts:** the hosted instance is live with a few artists on
  the default 1 GB `STORAGE_LIMIT_MB`, the same as Basic, so turning billing
  on takes nothing away. The Users screen marks any workspace above its plan
  limit, so the admin can give it a plan if needed.
- **Disk:** plans can promise more storage in total than the server's disk
  holds. The admin overview shows disk use and warns at 80%. Object storage
  is a later project; until then the maintainer watches the warning.
- Better Auth 1.7: check its bundled docs for the `admin` plugin options
  (impersonation off, ban behaviour) before relying on memory.
- Stripe: check current official docs for Checkout, Customer Portal, webhook
  signature verification and Managed Payments eligibility, and record the
  findings with the date in PROJECT_CONTEXT.

## 8. Approaches considered

1. **Merchant of record via Lemon Squeezy** (first pick in conversation):
   dropped, closed to new sellers.
2. **Stripe hosted Checkout behind a provider interface** (chosen): works
   both as merchant of record (Managed Payments) and as plain Stripe; Paddle
   can be added later.
3. **Paddle only:** fine, but ties the code to one company and its approval
   process before the maintainer has an account.

Admin role:
1. **Env list of admin emails:** simple, but an env file edit is the only
   control and there is no ban integration.
2. **Better Auth admin plugin + CLI grant** (chosen): ban/session handling
   built in; granting stays on the server.

## 9. Later: paid contact lists (recorded, not in scope)

Agreed direction: LinkTrack sends paid-list mail itself from the
maintainer's own domain through a sending service ("Artist via LinkTrack",
Reply-To the artist), so addresses stay hidden from the artist until a label
replies. Guardrails: only demo addresses labels publish themselves, with the
source page stored; a first-contact notice explaining why they got it, with
one-click removal (GDPR Art. 14); a public page where a label can fix or
remove its entry; a per-label cap across all artists; lists named by genre,
not by a third party's chart or brand; every message still approved by the
artist. Credits sold in packs, since card fees eat most of $0.99. Needs:
bought domain, sending service, and a CLAUDE.md rule 6 decision record.

## 10. Left to the builder

- Exact screen layouts within the existing style.
- How queued sends are paused for a suspended workspace (5.3 constraints).
- Which overview numbers are computed live vs cached.
- Splitting the work into branches and commits.
