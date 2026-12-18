# Admin Area and Paid Plans Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A platform admin area at `/admin` (overview, system health, users,
billing, audit log) and Basic / Pro / Max plans sold through Stripe hosted
Checkout, with billing off on self-hosted copies.

**Architecture:** Two phases on one branch each. Phase A (tasks 1–7) is the
admin area and works with no billing. Phase B (tasks 8–16) adds plan
entitlements, the billing provider interface with a Stripe adapter, the
webhook, legal pages and the artist plan screens. Pure rules live in
`src/server/domain/`, database access in `src/server/repositories/`,
orchestration in `src/server/services/`, as everywhere else in the repo.

**Tech Stack:** Next.js 16 App Router, Drizzle + Postgres, Better Auth 1.7,
pg-boss, next-intl, Vitest, Playwright. One new dependency in Phase B:
`stripe` (official SDK; needed for webhook signature checks and Checkout).

**Spec:** `docs/superpowers/specs/2026-12-18-admin-and-plans-design.md`

## Global Constraints

- Read CLAUDE.md first. Every server action, page and route checks auth and
  scope first and returns typed results; Zod at every boundary.
- All copy through next-intl (`src/i18n/messages/en.json`); no hard-coded strings; dark pixel style; phone layout works.
- Admin sees counts and account facts only (email, name, created, last
  sign-in, 2FA on/off, plan, storage, suspended). Never contacts, messages,
  tracks, audio, replies or listening events. No impersonation.
- Sending pace and daily caps are identical on every plan.
- Nothing is ever deleted because of a plan change or failed payment.
- Billing off (no provider env) ⇒ every feature unlocked, storage limit from
  `STORAGE_LIMIT_MB` exactly as today, `/pricing` returns 404.
- Storage limits: Basic 1024 MB, Pro 10240 MB, Max 51200 MB. Grace for
  `past_due`: 7 days after `currentPeriodEnd`.
- No tokens, emails, card data or audio URLs in logs or audit details.
- Migrations generated with `pnpm db:generate --name <name>`; next number is
  0021. Never edit a merged migration.
- Never commit `.vscode/`: stage with `git add -A -- . ':!.vscode'`.
- Each task ends with `pnpm lint && pnpm typecheck && pnpm test` green, plus
  `pnpm test:integration` when it touches the database. Dev Postgres is on
  port 5433: `DEV_POSTGRES_PORT=5433 INTEGRATION_DATABASE_URL=postgres://linktrack:linktrack@localhost:5433/linktrack_admin_test pnpm test:integration`;
  e2e: `DEV_POSTGRES_PORT=5433 E2E_DATABASE_URL=postgres://linktrack:linktrack@localhost:5433/linktrack_admin_e2e E2E_PORT=3250 pnpm test:e2e <spec>`.
- Commits: Conventional Commits, scopes from CLAUDE.md §8 (`auth`, `db`,
  `dashboard`, `ui`, `deploy`, `deps`…; use `admin`-related work under
  `auth` or `dashboard`, billing under a new `billing` scope, which this plan
  adds to CLAUDE.md §8 in task 16). No AI attribution.

**Deviation from the spec, recorded here and in task 16:** the spec picked
Better Auth's `admin` plugin. Its endpoints (set role, create user, set
password, impersonate…) would all have to be blocked, so the plan instead
adds two plain columns to `user` and one session hook. Same behaviour, no
extra endpoints. Task 16 updates spec §5.1 and §8 to say so.

## Review Focus

1. **A webhook arrives twice or out of order** (Stripe retries; a
   `subscription.updated` from an hour ago lands after a newer one): state
   must end as the newest event says. Pinned in task 12.
2. **An admin turns two-step sign-in off, or loses the role, while on
   `/admin`:** the very next request shows the "turn it on" screen or a 404,
   not cached admin pages. Pinned in tasks 2 and 7.
3. **A suspended artist had emails already queued:** none is delivered while
   suspended, none is lost, they resume after unsuspend. Pinned in task 4.
4. **A workspace drops from Max to Basic while holding 6 GB:** uploads are
   refused with the upgrade message, every existing track still plays and
   downloads. Pinned in task 9.
5. **A webhook names a workspace that no longer exists, or an unknown price
   id:** answered 200, logged by event id only, nothing crashes, nothing is
   created. Pinned in task 12.

---

# Phase A: admin area

### Task 1: Admin and suspension columns, audit table

**Files:**
- Modify: `src/server/db/schema/auth.ts` (user table)
- Create: `src/server/db/schema/admin.ts`, export from `src/server/db/schema/index.ts`
- Create: migration `0021_admin_area` (generated) plus a hand-added trigger in the same SQL file before it is committed
- Test: `src/server/db/schema.int.test.ts` (extend) or `src/server/db/admin-audit.int.test.ts`

**Interfaces:**
- Produces: `user.platformRole: text | null` (only value `"admin"`),
  `user.suspendedAt: timestamptz | null`, `user.suspendReason: text | null`.
  Table `admin_audit_event { id uuid pk, actorUserId uuid null → user (set null), action adminAuditAction, targetType text, targetId text null, note text null, details jsonb not null default {}, createdAt }`,
  index on `(createdAt desc)` and `(targetType, targetId)`.
  `adminAuditAction` pg enum: `admin_granted, admin_revoked, admin_signed_in, user_suspended, user_unsuspended, user_signed_out, plan_granted, plan_grant_revoked, legal_page_published, billing_cancel_failed`.
- The columns are NOT declared as Better Auth `additionalFields`, so no auth
  endpoint can read or write them.

- [ ] **Step 1: Write failing integration tests**
  - `it("refuses to update or delete an audit event")`: insert a row, then
    `await expect(db.update(adminAuditEvent)...).rejects.toThrow(/append-only/)`
    and the same for delete.
  - `it("ignores platformRole sent to the update-user endpoint")`: sign up a
    user through `getAuth().api.signUpEmail`, call
    `getAuth().api.updateUser({ body: { name: "X", platformRole: "admin" }, headers })`,
    expect the row's `platformRole` to be `null`.
- [ ] **Step 2: Run, expect FAIL** (table/columns missing).
- [ ] **Step 3: Add schema, generate migration, append to the SQL:**
  a `BEFORE UPDATE OR DELETE` trigger on `admin_audit_event` that raises
  `'admin_audit_event is append-only'`.
- [ ] **Step 4: Run integration tests, expect PASS;** `pnpm db:migrate` on a fresh DB works.
- [ ] **Step 5: Commit** `feat(db): add admin role, suspension and audit log tables`

### Task 2: Admin access rule and `requireAdmin`

**Files:**
- Create: `src/server/domain/admin-access.ts`, `src/server/domain/admin-access.test.ts`
- Create: `src/server/auth/admin.ts`
- Modify: `src/server/auth/session.ts` (`loadMember` also returns `platformRole`, `suspended`)

**Interfaces:**
- Produces: `adminAccess(input: { platformRole: string | null; twoFactorEnabled: boolean; suspended: boolean }): "allowed" | "needs_two_factor" | "not_found"`.
- Produces: `requireAdmin(): Promise<{ user: CurrentMember["user"] }>` —
  signed out ⇒ `redirect("/sign-in")`; `not_found` ⇒ `notFound()`;
  `needs_two_factor` ⇒ `redirect("/admin/two-factor")`. Reads the user row
  fresh on every call (no caching), so a role or 2FA change applies on the
  next request.
- Produces: `CurrentMember["user"]` gains `platformRole: string | null`.

- [ ] **Step 1: Unit tests** (`admin-access.test.ts`):
  role `"admin"` + 2FA + not suspended ⇒ `"allowed"`; role `"admin"`, no 2FA ⇒
  `"needs_two_factor"`; role `null` ⇒ `"not_found"`; role `"admin"`
  suspended ⇒ `"not_found"`; role `"Admin"` (wrong case) ⇒ `"not_found"`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement both.** `/admin/two-factor` is a page (task 7) that
  requires an admin role but not 2FA, and links to `/settings/security`.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `feat(auth): add the admin access rule`

### Task 3: `pnpm admin:grant` command

**Files:**
- Create: `src/server/cli/admin-grant-args.ts` (+ `.test.ts`), `src/server/cli/admin-grant.ts`
- Create: `src/server/services/admin-users.ts` (first functions)
- Create: `src/server/repositories/admin-audit.ts`
- Modify: `package.json` (`"admin:grant": "tsx --env-file-if-exists=.env src/server/cli/admin-grant.ts"`), `scripts/build-worker.mjs` (entry `admin-grant`), CLAUDE.md §5, `docs/DEPLOY.md`
- Test: `src/server/services/admin-users.int.test.ts`

**Interfaces:**
- Produces: `parseAdminGrantArgs(argv: string[]): { ok: true; args: { email: string; revoke: boolean } } | { ok: false; issues: string[] }`, `ADMIN_GRANT_USAGE`.
- Produces: `grantAdmin(input: { email: string; revoke: boolean }): Promise<{ ok: true; changed: boolean } | { ok: false; code: "user_not_found" | "ambiguous_email" }>` — writes an audit event (`admin_granted` / `admin_revoked`, actor `null`, note `"cli"`) only when `changed`.
- Produces: `recordAdminAudit(event: { actorUserId: string | null; action: AdminAuditAction; targetType: "user" | "workspace" | "legal_page" | "subscription"; targetId?: string; note?: string; details?: Record<string, string | number | boolean> }, executor?)`.

- [ ] **Step 1: Tests.** Args: `["a@example.com"]` ⇒ revoke false;
  `["a@example.com","--revoke"]` ⇒ revoke true; `[]` and two emails ⇒
  `ok:false`. Integration: grant sets `platformRole="admin"` and writes one
  audit row; granting again ⇒ `changed:false`, no second row; `--revoke`
  sets `null`; unknown email ⇒ `user_not_found`. Email match is
  case-insensitive with the same ambiguity rule as `resetPassword`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement**; the CLI mirrors `auth-reset-password.ts`
  (logger for errors, one stdout line for success, `closeDb()` in finally).
  Document both forms in CLAUDE.md §5 and DEPLOY.md:
  `pnpm admin:grant <email> [--revoke]` and
  `docker compose run --rm migrate node dist/admin-grant.cjs <email>`.
- [ ] **Step 4: Run, expect PASS;** `pnpm worker:build` produces `dist/admin-grant.cjs`.
- [ ] **Step 5: Commit** `feat(auth): add a command to grant the admin role`

### Task 4: Suspend, unsuspend, sign out everywhere

**Files:**
- Modify: `src/server/services/admin-users.ts`, `src/server/auth/auth.ts` (session.create hook), `src/server/repositories/sending.ts` (`claimNextEmail`, `listAccountsWithWork`)
- Test: `src/server/services/admin-users.int.test.ts`, `src/server/services/sending.int.test.ts`

**Interfaces:**
- Produces:
  - `suspendUser(input: { actorUserId: string; userId: string; reason: string }): Promise<{ ok: true } | { ok: false; code: "not_found" | "self" | "already" }>` — sets `suspendedAt`/`suspendReason`, deletes all the user's sessions, audit `user_suspended` with the reason as note. Phase B (task 15) adds the billing step after these.
  - `unsuspendUser(input: { actorUserId; userId }): Promise<{ ok: true } | { ok: false; code: "not_found" | "not_suspended" }>`.
  - `signOutEverywhere(input: { actorUserId; userId }): Promise<{ ok: true; sessionsRevoked: number } | { ok: false; code: "not_found" }>`.
  - `isWorkspaceSuspended(workspaceId, executor?): Promise<boolean>` — true when any `owner` member of the workspace is suspended.
- Behaviour: Better Auth `databaseHooks.session.create.before` returns
  `false` for a suspended user (all sign-in methods). `claimNextEmail`
  returns `{ kind: "paused" }` for a suspended workspace without claiming,
  leaving the message `queued`; `listAccountsWithWork` skips suspended
  workspaces.

- [ ] **Step 1: Integration tests:**
  - suspending revokes sessions and a fresh `signInEmail` is refused;
  - suspending yourself ⇒ `code:"self"`; reason is required (empty ⇒ Zod error at the action, task 7);
  - a workspace with 2 queued messages: suspend ⇒ `sendNextEmail` returns `paused` and both rows stay `queued`; unsuspend ⇒ next call sends one (Mailpit not needed: use the existing fake adapter pattern in `sending.int.test.ts`);
  - listening page of a suspended workspace still loads (call the listening service for a valid token ⇒ ok).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run integration, expect PASS.**
- [ ] **Step 5: Commit** `feat(auth): let the admin suspend an account`

### Task 5: Count audio served per workspace

**Files:**
- Create: `src/server/db/schema/admin.ts` addition `workspaceTrafficDaily`, migration `0022_workspace_traffic`
- Create: `src/server/repositories/traffic.ts`
- Modify: `src/server/services/listening-media.ts` (`streamAudio`, `streamDownloadFile`)
- Test: `src/server/services/listening-media.int.test.ts` (extend)

**Interfaces:**
- Produces: table `workspace_traffic_daily { workspaceId → workspace cascade, day date, bytesServed bigint default 0, pk(workspaceId, day) }`.
- Produces: `addServedBytes(workspaceId: string, bytes: number, day: Date): Promise<void>` (upsert, `bytesServed = bytesServed + excluded`), `servedBytesSince(since: Date): Promise<{ total: number; top: { workspaceId: string; workspaceName: string; bytes: number }[] }>` (top 5).
- Count the bytes actually sent in the response body (the range length for
  a 206), recorded once the response is built. A failure to record is
  logged and never breaks playback.

- [ ] **Step 1: Tests:** a full stream of an N-byte file adds N; a
  `bytes=0-99` range adds 100; two workspaces stay separate; download adds its size.
- [ ] **Step 2: FAIL. Step 3: implement. Step 4: PASS.**
- [ ] **Step 5: Commit** `feat(tracking): count audio bytes served per workspace`

### Task 6: Overview and health numbers

**Files:**
- Create: `src/server/repositories/admin-stats.ts`, `src/server/services/system-health.ts`, `src/server/domain/health-status.ts` (+ `.test.ts`)
- Modify: `src/lib/env.ts` (optional `BACKUP_DIR`, optional `APP_VERSION`), `.env.example`, `docker-compose.yml` (`x-app-env`: `BACKUP_DIR`, `APP_VERSION`; mount the host backup dir read-only into `web` at the same path), `scripts/server/update.sh` (export `APP_VERSION=$(git rev-parse --short HEAD)` before `docker compose up`)
- Test: `src/server/repositories/admin-stats.int.test.ts`

**Interfaces:**
- Produces: `adminOverview(now: Date): Promise<{ signUps7d: number; signUps30d: number; activeWorkspaces30d: number; emailsSentToday: number; emailsSent7d: number; bouncedAddresses7d: number; complaintOptOuts7d: number; uploadsBytes: number }>` (paying counts and income are added in task 15).
- Produces: `systemHealth(now: Date): Promise<HealthLine[]>` where
  `HealthLine = { key: "database" | "migrations" | "worker" | "jobs_failed" | "disk" | "audio_served" | "mail_accounts" | "backup" | "version"; status: "ok" | "warn" | "bad" | "hidden"; value: Record<string, string | number> }`.
- Produces: pure `diskStatus(usedRatio: number): "ok" | "warn" | "bad"` (warn ≥ 0.8, bad ≥ 0.95), `workerStatus(lastHeartbeat: Date | null, now: Date): "ok" | "warn" | "bad"` (ok ≤ 10 min, warn ≤ 30 min, bad otherwise or null), `backupStatus(newest: Date | null, now: Date): "ok" | "warn" | "bad"` (ok ≤ 26 h, warn ≤ 50 h, bad otherwise).
- Sources: worker heartbeat = newest completed `system.health` job in pg-boss's job table; failed jobs = pg-boss `failed` state in 24 h; DB size `pg_database_size(current_database())`; newest migration from drizzle's migrations table; disk via `fs.statfs(UPLOADS_DIR)`; backup = newest entry mtime in `BACKUP_DIR` (`hidden` when unset or unreadable); mail accounts failing = email accounts currently paused.

- [ ] **Step 1: Unit tests for the three status functions** with exact
  thresholds above (e.g. `diskStatus(0.79)==="ok"`, `0.8`⇒`"warn"`, `0.95`⇒`"bad"`).
- [ ] **Step 2: Integration test:** seed 2 users (one created 40 days ago),
  one sent email today ⇒ `signUps7d===1`, `signUps30d===1`, `emailsSentToday===1`; `systemHealth` returns every key, `backup` is `hidden` with no `BACKUP_DIR`.
- [ ] **Step 3: FAIL. Step 4: implement. Step 5: PASS.**
- [ ] **Step 6: Commit** `feat(dashboard): gather admin overview and system health`

### Task 7: Admin screens (overview, health, users, audit) and nav link

**Files:**
- Create: `src/app/(app)/admin/layout.tsx` (calls `requireAdmin`, renders a sub-nav), `admin/page.tsx` (overview), `admin/health/page.tsx`, `admin/users/page.tsx`, `admin/users/[userId]/page.tsx`, `admin/users/actions.ts`, `admin/audit/page.tsx`, `src/app/(app)/admin/two-factor/page.tsx` (outside the gated layout's 2FA check)
- Create: `src/server/repositories/admin-users.ts` (`searchUsers`, `getUserForAdmin`, `listAuditEvents`)
- Modify: `src/components/app-nav.tsx` (an "Admin" item, rendered only when the layout passes `isAdmin`), messages file (`admin.*` keys)
- Test: `tests/e2e/admin.spec.ts`

**Interfaces:**
- Consumes: `requireAdmin`, `adminOverview`, `systemHealth`, `suspendUser`, `unsuspendUser`, `signOutEverywhere`, `recordAdminAudit`.
- Produces: `searchUsers({ query?: string; page: number }): Promise<{ rows: AdminUserRow[]; hasMore: boolean }>` (25 per page, newest first, match on email or name, case-insensitive);
  `AdminUserRow = { id; email; name; createdAt; lastSignInAt: Date | null; twoFactorEnabled: boolean; suspendedAt: Date | null; workspaceId: string | null; storageBytes: number; storageLimitBytes: number | null }` (plan fields added in task 15);
  `listAuditEvents({ actorUserId?: string; targetId?: string; page: number })`.
- Server actions: `suspendUserAction`, `unsuspendUserAction`, `signOutEverywhereAction`, each `requireAdmin()` first, Zod (`reason` 3–500 chars), typed result.
- Entering `/admin` writes one `admin_signed_in` audit event per admin
  session (not per page view): key it by session id in `details`.

- [ ] **Step 1: e2e tests** (`admin.spec.ts`, users created with the existing support helpers; admin granted with `grantAdmin` against the e2e DB):
  - non-admin opening `/admin` sees the 404 page; nav has no Admin item;
  - admin without 2FA is sent to `/admin/two-factor`;
  - admin with 2FA sees Overview numbers and the Health lines; opens Users, finds the artist by email, suspends with a reason; the artist's next page load lands on sign-in and signing in fails; the audit page shows the suspension with the reason;
  - revoking the role in the DB while the admin is on `/admin/users` ⇒ next navigation shows 404 (Review Focus 2);
  - phone viewport: users list readable, no horizontal scroll.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement the screens** (lists as cards on phone, table on wide screens; reuse existing UI components).
- [ ] **Step 4: Run e2e + lint + typecheck, expect PASS;** check in the browser (happy path + suspend with empty reason shows the error).
- [ ] **Step 5: Commit** `feat(dashboard): add the admin area`

**Phase A checkpoint:** merge-ready on its own. Update CHANGELOG
(Unreleased → Added) in task 7's commit.

---

# Phase B: plans and billing

### Task 8: Plan entitlements and the effective-plan rule

**Files:**
- Create: `src/server/domain/plans.ts`, `src/server/domain/plans.test.ts`

**Interfaces:**
- Produces: `PLAN_IDS = ["basic","pro","max"] as const`, `type PlanId`, `type EffectivePlan = PlanId | "unlimited"`.
- Produces: `entitlementsFor(plan: EffectivePlan): { storageMb: number | null; listCreditsPerMonth: number; customBranding: boolean; teamSeats: number }` —
  free `{1024,0,false,1}`, pro `{10240,1,true,1}`, max `{51200,3,true,3}`, unlimited `{null, Number.MAX_SAFE_INTEGER, true, Number.MAX_SAFE_INTEGER}`; for `unlimited` (`storageMb: null`) the caller uses `STORAGE_LIMIT_MB`.
- Produces: `PAST_DUE_GRACE_DAYS = 7`, `resolvePlan(input: { billingEnabled: boolean; subscription: { plan: PlanId; status: "active"|"trialing"|"past_due"|"canceled"|"incomplete"; currentPeriodEnd: Date } | null; grant: { plan: PlanId; endsAt: Date | null } | null; now: Date }): EffectivePlan`.
- Produces: `planRank(plan: PlanId): number` (free 0, pro 1, max 2).

- [ ] **Step 1: Unit tests:** billing off ⇒ `"unlimited"` whatever the rows;
  active pro ⇒ pro; trialing max ⇒ max; past_due pro, now = periodEnd + 6 d ⇒ pro, + 8 d ⇒ free; canceled ⇒ free; incomplete ⇒ free; grant max (no end) + active pro ⇒ max; grant pro ended yesterday + nothing ⇒ free; grant pro + active max ⇒ max; entitlement values exactly as listed.
- [ ] **Step 2: FAIL. Step 3: implement. Step 4: PASS.**
- [ ] **Step 5: Commit** `feat(billing): define plan entitlements`

### Task 9: Subscription, grant and billing-event tables; per-workspace storage limit

**Files:**
- Create: `src/server/db/schema/billing.ts` (+ index export), migration `0023_billing`
- Create: `src/server/repositories/billing.ts`, `src/server/services/plans.ts`
- Modify: `src/server/services/track-audio.ts` (`workspaceStorageLimit(workspaceId)`), `src/app/(app)/tracks/[trackId]/page.tsx`, anything else calling the old zero-arg function, `src/server/repositories/` `replaceTrackAudio` caller
- Test: `src/server/services/plans.int.test.ts`, `src/server/services/track-audio.int.test.ts` (extend)

**Interfaces:**
- Produces tables (spec §6.3): `workspace_subscription { workspaceId pk → workspace cascade, plan planId enum, status subscriptionStatus enum, provider text, providerCustomerId text, providerSubscriptionId text unique, currentPeriodEnd timestamptz, cancelAtPeriodEnd bool, providerUpdatedAt timestamptz, updatedAt }`;
  `workspace_plan_grant { id, workspaceId → cascade, plan, endsAt null, note text not null, grantedBy → user set null, createdAt, revokedAt null }` (at most one row with `revokedAt is null` per workspace: partial unique index);
  `billing_event { id, provider, providerEventId, type, workspaceId null, amountMinor int null, currency text null, status text null, receivedAt, processedAt null, unique(provider, providerEventId) }`.
- Produces: `billingEnabled(): boolean` (from task 10's config; until task 10 lands, returns `false`), `effectivePlan(workspaceId, now?: Date): Promise<EffectivePlan>`, `workspaceStorageLimit(workspaceId: string): Promise<number | null>` (bytes; `unlimited` ⇒ `storageLimitBytes(env().STORAGE_LIMIT_MB)`).
- Produces repo functions: `getPlanInputs(workspaceId)`, `activeGrant(workspaceId)`, `grantPlan({ workspaceId, plan, endsAt, note, grantedBy })` (revokes any previous active grant in the same transaction), `revokeGrant({ workspaceId, actorUserId })`.

- [ ] **Step 1: Integration tests:** with billing forced on (inject `billingEnabled` via a deps param or env in the test): no rows ⇒ 1 GB limit; active pro row ⇒ 10 GB; grant max ⇒ 50 GB; billing off ⇒ `STORAGE_LIMIT_MB`.
  Review Focus 4: workspace on max with 6 GB stored, subscription set to `canceled` ⇒ upload refused with `storage_full`, `streamAudio` for an existing track still returns 200 and the download route still works.
- [ ] **Step 2: FAIL. Step 3: implement (the locked recheck in `replaceTrackAudio` stays). Step 4: PASS.**
- [ ] **Step 5: Commit** `feat(billing): store plans and use them for the storage limit`

### Task 10: Billing configuration

**Files:**
- Modify: `src/lib/env.ts` (+ `env.test.ts`), `.env.example`, `docker-compose.yml` (`x-app-env`), `docs/DEPLOY.md` ("Taking payments")
- Create: `src/server/services/billing-config.ts`

**Interfaces:**
- Env (all optional): `BILLING_PROVIDER` (`stripe`), `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PRO_MONTHLY`, `STRIPE_PRICE_PRO_YEARLY`, `STRIPE_PRICE_MAX_MONTHLY`, `STRIPE_PRICE_MAX_YEARLY`, `STRIPE_MANAGED_PAYMENTS` (boolean flag, default false).
- Produces: `billingConfig(): BillingConfig | null` — `null` when `BILLING_PROVIDER` is unset; when it is `stripe`, every `STRIPE_*` except the flag is required (env parse fails fast naming the missing variable). `BillingConfig = { provider: "stripe"; secretKey; webhookSecret; prices: Record<"pro"|"max", Record<"monthly"|"yearly", string>>; managedPayments: boolean }`.
- `billingEnabled()` from task 9 now returns `billingConfig() !== null`.

- [ ] **Step 1: env tests:** none set ⇒ `null`; `BILLING_PROVIDER=stripe` without `STRIPE_WEBHOOK_SECRET` ⇒ throws mentioning `STRIPE_WEBHOOK_SECRET`; all set ⇒ config with the four price ids mapped.
- [ ] **Step 2: FAIL. Step 3: implement + docs. Step 4: PASS.**
- [ ] **Step 5: Commit** `feat(billing): add the payment settings`

### Task 11: `BillingProvider` interface and Stripe adapter

**Files:**
- Create: `src/server/billing/types.ts`, `src/server/billing/stripe.ts`, `src/server/billing/stripe.test.ts`, `src/server/billing/index.ts` (`billingProvider(): BillingProvider | null`)
- Modify: `package.json` (`stripe`; state why in the PR), `docs/PROJECT_CONTEXT.md` (dated findings from Stripe's docs: Checkout subscription mode, Customer Portal, webhook signatures, Managed Payments parameters and eligibility; §7: the buyer's email and workspace id go to Stripe)

**Interfaces:**
- Produces:
  ```ts
  export type BillingInterval = "monthly" | "yearly";
  export type BillingEvent =
    | { kind: "subscription_changed"; eventId: string; occurredAt: Date; workspaceId: string | null; customerId: string; subscriptionId: string; plan: PlanId | null; status: SubscriptionStatus; currentPeriodEnd: Date; cancelAtPeriodEnd: boolean }
    | { kind: "payment"; eventId: string; occurredAt: Date; workspaceId: string | null; amountMinor: number; currency: string; status: "paid" | "refunded" | "failed" }
    | { kind: "ignored"; eventId: string; type: string };
  export interface BillingProvider {
    readonly name: "stripe";
    createCheckout(input: { workspaceId: string; email: string; customerId: string | null; plan: Exclude<PlanId, "basic">; interval: BillingInterval; successUrl: string; cancelUrl: string }): Promise<{ url: string }>;
    createPortal(input: { customerId: string; returnUrl: string }): Promise<{ url: string }>;
    parseWebhook(rawBody: string, signature: string | null): Promise<BillingEvent | { kind: "invalid_signature" }>;
    cancelAtPeriodEnd(subscriptionId: string): Promise<{ ok: true } | { ok: false; code: "provider_error" }>;
  }
  ```
- Stripe specifics: hosted Checkout only (mode `subscription`),
  `client_reference_id` and `subscription_data.metadata.workspaceId` = the
  workspace id; plan derived from the price id via `BillingConfig.prices`
  (unknown price ⇒ `plan: null`); Managed Payments enabled through whatever
  Checkout parameter Stripe's current docs specify when `managedPayments` is
  true (record the exact parameter in PROJECT_CONTEXT). Handled event types:
  `customer.subscription.created|updated|deleted` ⇒ `subscription_changed`;
  `invoice.paid`, `invoice.payment_failed`, `charge.refunded` ⇒ `payment`;
  anything else ⇒ `ignored`.

- [ ] **Step 1: Unit tests** (Stripe SDK's `webhooks.generateTestHeaderString` for signatures; the SDK client injected so Checkout calls are asserted without network):
  bad signature ⇒ `invalid_signature`; signed `customer.subscription.updated` with the pro monthly price ⇒ `subscription_changed` with `plan:"pro"` and the metadata workspace id; unknown price ⇒ `plan:null`; `customer.subscription.deleted` ⇒ status `canceled`; `invoice.paid` ⇒ `payment` with amount and currency; `product.created` ⇒ `ignored`; `createCheckout` passes `client_reference_id`, the right price id and the metadata.
- [ ] **Step 2: FAIL. Step 3: implement. Step 4: PASS.**
- [ ] **Step 5: Commit** `feat(billing): add the Stripe adapter`

### Task 12: Webhook route and event handling

**Files:**
- Create: `src/app/api/billing/webhook/route.ts`, `src/server/services/billing-events.ts`
- Test: `src/server/services/billing-events.int.test.ts`

**Interfaces:**
- Produces: `handleBillingEvent(event: Exclude<BillingEvent, { kind: "invalid_signature" }>, provider: string): Promise<"processed" | "duplicate" | "ignored" | "stale">`.
- Route: `POST` only, raw body (`await request.text()`), provider null ⇒ 404;
  `invalid_signature` ⇒ 400; everything else ⇒ 200 after handling. No auth
  session (Stripe calls it); rate-limited like other public routes.
- Rules: insert `billing_event` first with `on conflict do nothing`; a
  conflict ⇒ `"duplicate"`, nothing else changes. `subscription_changed`
  upserts `workspace_subscription` only when `occurredAt` is newer than the
  stored `providerUpdatedAt` (else `"stale"`). Workspace missing or
  `plan:null` ⇒ `"ignored"`, logged with event id only.

- [ ] **Step 1: Integration tests:** same event twice ⇒ `"processed"` then `"duplicate"`, one row change (Review Focus 1); an `updated` event dated 10:00 after one dated 11:00 ⇒ `"stale"`, row keeps the 11:00 state; unknown workspace id ⇒ `"ignored"`, no subscription row created (Review Focus 5); `payment` event stores amount/currency/status on `billing_event`; route returns 400 on a bad signature and 200 on a good one (call the route handler directly with a signed body).
- [ ] **Step 2: FAIL. Step 3: implement. Step 4: PASS.**
- [ ] **Step 5: Commit** `feat(billing): process payment webhooks once and in order`

### Task 13: Legal pages and the billing-live gate

**Files:**
- Create: schema `legal_page` in `src/server/db/schema/billing.ts` (migration `0024_legal_pages`), `src/server/repositories/legal-pages.ts`, `src/server/legal/templates/{terms,privacy,refunds}.md`, `src/server/domain/plain-text-doc.ts` (+ `.test.ts`)
- Create: `src/app/terms/page.tsx`, `src/app/refunds/page.tsx` (styled like the existing `src/app/privacy/page.tsx`), `src/app/(app)/admin/legal/page.tsx` + `actions.ts`
- Modify: `src/app/privacy/page.tsx` — it already exists (translated sections, linked from Google sign-in setup). When a published `privacy` row exists, render it instead; otherwise keep today's translated page unchanged.
- Modify: `src/server/services/billing-config.ts` (`billingLive()`)

**Interfaces:**
- Produces: table `legal_page { slug enum('terms','privacy','refunds') pk, body text not null, publishedAt null, updatedBy → user set null, updatedAt }`.
- Produces: `parsePlainTextDoc(body: string): ({ kind: "h1" | "h2"; text: string } | { kind: "p"; text: string })[]` — lines starting `# `/`## ` are headings, blank lines separate paragraphs, everything else is text; no HTML is ever rendered (React escapes it). No markdown dependency.
- Produces: `getLegalPage(slug)`, `saveLegalPage({ slug, body, actorUserId })`, `publishLegalPage({ slug, actorUserId })` (audit `legal_page_published`), `billingLive(): Promise<boolean>` = `billingConfig() !== null` && all three pages published.
- `/terms` and `/refunds` 404 until published; `/privacy` falls back to today's page. The admin editor starts from the template when no row exists; the privacy template is today's English privacy text plus a "Payments" section naming Stripe, replacing the "no third parties" section, which stops being true once billing is on. Templates say clearly at the top that they must be reviewed and are not legal advice, and name no real person or company (instance name from settings/env).

- [ ] **Step 1: Tests:** `parsePlainTextDoc` cases (heading, two paragraphs, `<script>` stays text); integration: `billingLive()` false with config but 2 of 3 published, true with all 3; publishing writes an audit row.
- [ ] **Step 2: FAIL. Step 3: implement. Step 4: PASS.**
- [ ] **Step 5: Commit** `feat(billing): add editable terms, privacy and refund pages`

### Task 14: Artist plan screen and pricing page

**Files:**
- Create: `src/app/(app)/settings/plan/page.tsx`, `settings/plan/actions.ts`, `src/app/pricing/page.tsx`
- Modify: `src/components/app-nav.tsx` (SETTINGS gains `plan`), `src/app/(app)/tracks/[trackId]/audio-upload.tsx` (Upgrade link), `src/server/billing/types.ts` + `stripe.ts` (`getPrices`), `src/i18n/messages/en.json`
- Test: `tests/e2e/plan.spec.ts`

**Interfaces:**
- Consumes: `effectivePlan`, `workspaceStorageLimit`, `storageUsage`, `billingLive`, `billingProvider()`.
- Actions: `startCheckoutAction({ plan: "pro"|"max", interval })` and `openBillingPortalAction()` — `requireMember()`, owner role only, `billingLive()` else `{ ok:false, code:"billing_off" }`, return `{ ok: true; url }` and the client navigates.
- Plan page: plan name, storage used/limit, renews/ends on, cancel-at-period-end notice, Upgrade (both plans, monthly/yearly) or Manage billing; given plans show "Given by the site admin until <date>". Billing off ⇒ one line: everything is unlocked on this server.
- `/pricing` (`src/app/pricing/page.tsx`): 404 unless `billingLive()`; lists only live entitlements (storage). Prices come from Stripe (add `getPrices(): Promise<Record<"pro"|"max", Record<BillingInterval, { amountMinor: number; currency: string }>>>` to `BillingProvider` in this task), cached for 1 hour with the caching API in Next 16's bundled docs; on failure the page shows plan names without prices.
- Upload line gets "Upgrade" linking `/settings/plan` only when billing is live and the limit is plan-based.

- [ ] **Step 1: e2e tests** (billing is off in the e2e instance): the Plan page says everything is unlocked and has no Upgrade button; `/pricing` is 404; on a phone viewport the Plan page has no horizontal scroll.
- [ ] **Step 2: Unit tests:** action guard — non-owner ⇒ `forbidden`, billing off ⇒ `billing_off`; `getPrices` maps the four price ids (SDK injected).
- [ ] **Step 3: FAIL. Step 4: implement. Step 5: PASS;** browser check.
- [ ] **Step 6: Commit** `feat(billing): add the plan screen and pricing page`

### Task 15: Admin billing screen, give a plan, suspension stops billing

**Files:**
- Create: `src/app/(app)/admin/billing/page.tsx`
- Modify: `admin/users/[userId]/page.tsx` + `actions.ts` (give / remove plan), `src/server/services/admin-users.ts` (`suspendUser` billing step), `src/server/repositories/admin-stats.ts` (paying counts, monthly income), `admin-users.ts` repo (`AdminUserRow` gains `plan: EffectivePlan; planSource: "paid" | "given" | "basic" | "unlimited"; overLimit: boolean`)
- Test: `src/server/services/admin-users.int.test.ts`, `tests/e2e/admin.spec.ts`

**Interfaces:**
- Actions: `grantPlanAction({ userId, plan: "pro"|"max", endsAt: string | null, note: 3–200 chars })`, `revokePlanAction({ userId })` — audit `plan_granted` / `plan_grant_revoked`.
- `suspendUser` after banning: if the workspace has an active provider
  subscription not already cancelling, call `cancelAtPeriodEnd`; on
  `provider_error` keep the suspension, write audit `billing_cancel_failed`,
  return `{ ok: true; billingStopped: false }` (otherwise `true`); the user
  page shows "Billing not stopped — retry" with a retry action.
- Overview adds `payingWorkspaces: Record<"pro"|"max", number>` and
  `monthlyIncomeMinor: Record<currency, number>` computed from active
  subscriptions and the newest `payment` amount per subscription (yearly ÷ 12).
- Billing screen: subscriptions (workspace name, plan, status, renews/ends),
  last 50 payments, link to the Stripe dashboard. Hidden sections with a
  "Billing is off" line when not configured.

- [ ] **Step 1: Tests:** integration — suspend with an injected provider whose `cancelAtPeriodEnd` fails ⇒ suspended, `billingStopped:false`, audit row `billing_cancel_failed`; succeeds ⇒ `billingStopped:true`; monthly income: one pro monthly at 700 USD-minor and one max yearly at 19000 ⇒ `{ USD: 700 + 1583 }` (yearly ÷ 12, rounded). e2e (billing off there) — admin gives Pro with a note and an end date ⇒ the Users row shows "Pro · given" and the audit page lists `plan_granted` with the note; removing it shows "Basic". The 10 GB effect itself is covered by task 9's integration test.
- [ ] **Step 2: FAIL. Step 3: implement. Step 4: PASS.**
- [ ] **Step 5: Commit** `feat(billing): let the admin give plans and see sales`

### Task 16: Docs and wrap-up

**Files:**
- Modify: `CHANGELOG.md` (Unreleased → Added: admin area; plans and billing), `README.md` (plans on the hosted site; self-hosted is unlimited), `docs/PROJECT_CONTEXT.md` (§10.1a decision entry dated 2026-12-18: admin area, plans, Stripe; §7 data to Stripe), CLAUDE.md §5 (`admin:grant`) and §8 (scope `billing`), spec §5.1/§8 (columns instead of the admin plugin), `docs/DEPLOY.md` (turning on payments: create Stripe products and prices, set env, add the webhook endpoint `https://<host>/api/billing/webhook`, publish the three legal pages)

- [ ] **Step 1:** write the docs.
- [ ] **Step 2:** full run: `pnpm lint && pnpm typecheck && pnpm test`, integration, full e2e; `pnpm db:migrate` on a fresh database; `pnpm build`.
- [ ] **Step 3: Commit** `docs: explain the admin area and paid plans`
