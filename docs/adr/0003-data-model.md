# ADR-0003: Data model for the email MVP

- **Status:** Proposed (approved by the maintainer on 2026-12-15; Accepted when merged)
- **Date:** 2026-12-15
- **Deciders:** maintainer

## Context

Phase 1 delivers email end to end: track library, contacts, an SMTP/IMAP account, the campaign wizard, paced and idempotent sending, the listening page with tracking and feedback, reply detection, opt-out, and the dashboard and contact timeline (PROJECT_CONTEXT §8). The schema is hard to change once self-hosters have data, so this ADR fixes it before any table is written.

Inputs:

- the draft model in PROJECT_CONTEXT §6,
- the product rules in CLAUDE.md §2 (approval, confidentiality, opt-out, minimal data),
- the tracking rules in ADR-0002,
- the Phase 1 spikes (PROJECT_CONTEXT §3, 2026-12-15). The SoundCloud widget fires `PLAY_PROGRESS` about every 19 ms. A SoundCloud secret token is shared by every recipient and visible in the widget src. Dead Dropbox links answer `200 text/html`. Reply detection can match `In-Reply-To` on any IMAP server.

Phase 0 already has `user`, `session`, `account`, `verification`, `two_factor` (Better Auth), `workspace` and `workspace_member`.

## Decision

### 1. Conventions

- **Ids** are UUIDs (`defaultRandom()`), except `listen_event`, which uses a `bigint` identity because it is the only high-volume table.
- **Timestamps** are `timestamptz` in UTC: `created_at` and `updated_at` everywhere, plus explicit event times (`sent_at`, `received_at`, …).
- **Every domain table has `workspace_id`**, children included, so every query can filter on it directly.
- **Cross-workspace references are impossible at the database level.** Each parent has `unique (workspace_id, id)`, and children reference it with a composite foreign key `(workspace_id, parent_id)`. A bug that mixes workspaces fails on insert instead of leaking data.
- **All data access goes through repository functions** in `src/server/repositories/` that take `workspaceId` as their first argument. Server Actions and route handlers never call `db()` directly. An integration test checks, for every repository, that a row from workspace A is invisible from workspace B.
- **Enums** are Postgres enums. Adding a value later is a cheap `ALTER TYPE … ADD VALUE`.
- **Archiving, not soft delete.** Tracks, contacts and campaigns get `archived_at`, which hides them from lists. Real deletion is a separate, explicit action (see §7).

### 2. Secrets and sensitive values

- **Encryption at rest** (`src/server/crypto/`): AES-256-GCM with a random 96-bit IV per value. It is stored as text in the form `v1.<keyId>.<iv>.<ciphertext+tag>` (base64url), with the version, key id and purpose bound as associated data. Sub-keys are derived from `ENCRYPTION_KEY` with HKDF-SHA256 and a purpose label (`credentials`, `asset-url`, `suppression`), so one leaked derived key does not open the others. The `keyId` is a one-way 8-character fingerprint of the key, derived the same way. It makes rotation possible: with the old key in `ENCRYPTION_KEY_PREVIOUS`, `pnpm keys:rotate` re-encrypts every value under the new key (procedure in SECURITY.md).
- **Blind index.** Where an encrypted value must be looked up, an HMAC-SHA256 of the normalized value is stored next to it, keyed with an HKDF sub-key and prefixed with the key id. Rotation recomputes it from the decrypted value, and lookups during a rotation try every configured key. For suppression, the HMAC covers the workspace id and channel too, so the same address gives unrelated indexes in two workspaces.
- **Encrypted columns:** channel account credentials, every track asset URL (Dropbox `rlkey`s and SoundCloud secret tokens are as sensitive as the audio), suppression entries (§6), and the key of the codes kept for erased contacts (§6).
- **Listening tokens are never stored**, only their SHA-256 hash (§5). A token is 128 random bits, so a plain hash is enough.

### 3. Tables

```mermaid
erDiagram
  workspace ||--|| artist_profile : has
  workspace ||--o{ track : owns
  track ||--o{ track_asset : has
  workspace ||--o{ contact : owns
  workspace ||--o{ suppression : keeps
  workspace ||--o{ channel_account : owns
  track ||--o{ campaign : "promoted in"
  campaign ||--o{ campaign_recipient : targets
  contact |o--o{ campaign_recipient : "is (null after erase)"
  campaign_recipient ||--o{ message : gets
  message ||--o{ message_transition : logs
  campaign_recipient ||--|| listen_link : has
  listen_link ||--o{ listen_session : opened_in
  listen_session ||--o{ listen_event : records
  listen_link ||--o| feedback : receives
  message ||--o{ reply : receives
  workspace ||--o{ audit_log : records
```

**Workspace settings** (new columns on `workspace`): `timezone` (IANA, the artist's; follows their device), `default_link_expiry_days` (default 30), `raw_event_retention_days` (default 180), `privacy_notice` (text shown on the editable privacy page), `mailing_address` (optional, added to the email footer when set).

| Table | Key columns | Notes |
|---|---|---|
| `artist_profile` | `workspace_id` (PK), `display_name`, `bio`, `links` (jsonb: soundcloud, instagram, spotify, beatport, bandcamp, website), `signature` | One per workspace. Source of the `{{artist}}` and `{{signature}}` merge fields. |
| `track` | `title`, `version`, `artist_display`, `bpm` (check 40–250), `musical_key`, `genre`, `artwork_url`, `status` (`unreleased`/`scheduled`/`released`), `release_date`, `duration_seconds`, `highlight_seconds`, `notes`, `archived_at` | `highlight_seconds` is the "best moment" timestamp for label pitches (§5 of PROJECT_CONTEXT). `duration_seconds`, when known, caps reported listening time (§5). |
| `track_asset` | `track_id`, `kind` (`soundcloud_secret`/`soundcloud_public`/`dropbox`), `purpose` (`stream`/`download`), `url_encrypted`, `url_display` (redacted, for lists), `soundcloud_track_id`, `is_primary`, `last_checked_at`, `last_check_result` (`ok`/`not_audio`/`unreachable`) | Partial unique index: one primary `stream` asset per track. The SoundCloud track id comes from oEmbed when the asset is saved, so the listening page never calls oEmbed. `upload` arrives in Phase 3 as a new enum value. |
| `contact` | `name`, `alias`, `role` (`dj`/`producer`/`label`/`press`/`other`), `email`, `email_normalized`, `soundcloud_url`, `soundcloud_url_normalized`, `trackstack_inbox_url`, `instagram_handle`, `whatsapp_number` (E.164), `country` (ISO 3166-1 alpha-2), `timezone` (unused since 2026-12-29, #257), `genres` (text[]), `tags` (text[], GIN index), `tier` (`A`/`B`/`C`), `preferred_channel` (a `delivery_channel`), `label_demo_policy`, `notes`, `do_not_contact`, `last_contacted_at`, `archived_at` | Unique `(workspace_id, email_normalized)` and `(workspace_id, soundcloud_url_normalized)` where not null. These keys drive CSV de-duplication. `do_not_contact` is the artist's own flag. Recipient opt-outs live in `suppression`. |
| `suppression` | `channel` (`suppression_channel`: `email`/`soundcloud`/`trackstack`/`instagram`/`whatsapp`), `value_encrypted`, `value_hmac`, `source` (`unsubscribe_link`/`listening_page`/`manual`/`bounce`/`complaint`), `created_at` | Unique `(workspace_id, channel, value_hmac)`. Survives contact deletion (§6). |
| `channel_account` | `type` (`smtp_imap`), `label`, `from_name`, `from_email`, `smtp_host`, `smtp_port`, `smtp_security` (`tls`/`starttls`/`none`; `none` only for local test servers such as Mailpit), `smtp_username`, `imap_host`, `imap_port`, `imap_security`, `imap_username` (all four or none), `imap_mailbox`, `credentials_encrypted` (JSON: SMTP and IMAP passwords), `daily_cap` (default from `DEFAULT_DAILY_SEND_CAP`, 50; check 1–2,000), `pace_min_seconds` (30), `pace_max_seconds` (90), `next_send_at`, `imap_uid_validity`, `imap_last_uid`, `imap_last_synced_at`, `status` (`active`/`paused`/`error`), `last_error`, `last_verified_at` | Credentials never leave the server. `next_send_at` and a row lock serialize sending per account. Without IMAP settings, reply detection is off and replies are logged by hand. |
| `campaign` | `track_id`, `name`, `channel_account_id`, `subject_template`, `body_template`, `link_expiry_days`, `allow_download` (default false), `deliver_in_morning` (default false, 2026-12-19; unused since 2026-12-29, #257), `status` (`draft`/`active`/`completed`/`cancelled`), `created_by`, `archived_at` | Templates hold the shared text with merge fields. Per-recipient text lives on `message`. |
| `campaign_recipient` | `campaign_id`, `contact_id` (nullable; the foreign key blocks deleting a referenced contact, and erasure sets it to null in the same transaction), `channel` (`delivery_channel`: `email`/`soundcloud`/`trackstack`), `display_name_snapshot`, `follow_up_at` (optional workspace-local schedule stored as UTC) | Unique `(campaign_id, contact_id, channel)`: a contact is in a campaign at most once per channel (amended 2026-12-17, migration 0015; it was once per campaign). Each channel has its own listening link, so its stats stay per channel. The snapshot keeps the dashboard readable after erasure (§7) and is cleared with it. The optional time may not precede seven days after the initial message was sent. |
| `message` | `campaign_recipient_id`, `kind` (`initial`/`follow_up`), `channel_account_id`, `to_address`, `opened_addresses` (§6), `subject`, `body`, `own_text` (2026-12-30: whether the artist wrote the text for this person; false follows the shared message, null is from before), `state`, `approved_at`, `approved_by`, `queued_at`, `send_after` (2026-12-19: a queued email is not sent before it, null means at once), `send_delay_minutes` (2026-12-29: how long after its approval an email may go, null without a delay of its own), `sent_at`, `failed_at`, `attempts`, `error_code`, `error_message` (redacted), `smtp_message_id` | Unique `(campaign_recipient_id, kind)`. The message id is the idempotency key. `subject`/`body` are the final text, except that the listening link appears as a `{{listen_link}}` placeholder (§5). Follow-up messages are created as `draft` after seven days only for unopened, unreplied, contactable initial messages, and still need explicit approval. Index `(channel_account_id, sent_at)` for the rolling 24-hour cap. |
| `message_transition` | `message_id`, `from_state` (null when the message is created), `to_state`, `actor_kind` (`transition_actor`: `user`/`worker`/`system`), `actor_user_id`, `reason`, `created_at` | Every state change, written in the same transaction as the change. Feeds the contact timeline. |
| `listen_link` | `campaign_recipient_id` (unique), `token_issued_at` (latest token; null until one is issued), `expires_at`, `revoked_at`, `allow_download`, aggregates: `first_viewed_at`, `last_activity_at`, `sessions`, `plays`, `max_depth_percent`, `listened_ms`, `completed_at`, `downloads` | Aggregates are updated in the same transaction as each accepted event, and they survive event retention. |
| `listen_session` | `listen_link_id`, `started_at`, `ua_class` (`desktop`/`mobile`/`tablet`/`unknown`), `ip_hash`, `listened_ms`, `heard` (added 2026-12-19: the parts heard, for the heat map), `heard_length_ms` (added 2026-12-25: how long the sound they are from was), `last_seen_at` | Created on the first valid beacon (§5), never on a plain `GET`. |
| `listen_event` | `listen_session_id`, `type` (`page_view`, `play_start`, `progress_25`, `progress_50`, `progress_75`, `complete`, `download`, `feedback`), `position_ms`, `created_at` | Partial unique index on `(listen_session_id, type)` for the one-per-session types (all but `download` and `feedback`), so the database removes duplicates. Listened time lives on the session, not in events. |
| `feedback` | `listen_link_id` (unique), `rating` (1–5), `will_play` (`yes`/`maybe`/`no`), `preferred_version`, `comment` (≤ 2,000 chars), `public_credit`, `credit_name` | One per recipient, editable. `public_credit` is consent to appear on the support list. |
| `reply` | `message_id`, `source` (`imap`/`manual`), `received_at`, `snippet` (≤ 280 chars), `reply_message_id`, `imap_uid` | Unique `(workspace_id, reply_message_id)` so a re-sync never adds the same reply twice. |
| `audit_log` | `actor_kind` (`audit_actor`: `user`/`system`/`recipient`), `actor_user_id`, `action`, `entity`, `entity_id`, `meta` (jsonb, never secrets or contact data), `created_at` | Settings changes, exports, erasures, opt-outs, key rotation, revocations. |

### 4. Message states

```
draft ──approve──▶ approved ──queue──▶ queued ──claim──▶ sending ──deliver──▶ sent
                       │                                    ├──requeue──▶ queued
                       │                                    └──fail / recover_stuck──▶ failed
                       └──queue (assisted channels)──▶ awaiting_manual ──mark_sent──▶ sent
failed, cancelled ──reopen──▶ draft (a new approval is needed)
```

| Event | From → to | By |
|---|---|---|
| `approve` | `draft` → `approved`, only while the message still has the subject, text and address that Review showed (2026-12-30) | artist |
| `queue` | `approved` → `queued` (email) or `awaiting_manual` (SoundCloud, Trackstack) | app, worker |
| `claim` | `queued` → `sending` | worker |
| `deliver` | `sending` → `sent` | worker |
| `requeue` | `sending` → `queued`, only when the attempt certainly never reached the SMTP server | worker |
| `fail` | `sending` → `failed` | worker |
| `recover_stuck` | `sending` → `failed`, reason `delivery_unknown` | worker |
| `suppress` | `queued` or `awaiting_manual` → `cancelled`, reason `suppressed` | worker, app |
| `cancel` | `draft`, `approved`, `queued` or `awaiting_manual` → `cancelled` | artist |
| `mark_sent` | `awaiting_manual` → `sent`; `failed` → `sent` for email, after the artist found it in the Sent folder | artist |
| `reopen` | `failed` or `cancelled` → `draft` | artist |
| `hold_for_release` | `approved`, `queued` or `awaiting_manual` → `draft`, reason `track_not_out`: an "It's out" thank-you whose track is no longer out (amended 2026-12-23) | artist (Not out yet), worker, app |
| `hold_for_audio` | `queued` or `awaiting_manual` → `draft`, reason `nothing_to_play`: the audio was taken away after the approval, so the last check before delivery stops the message (amended 2026-12-27) | worker, app |
| `hold_for_address` | `approved` or `queued` → `draft`, reason `address_changed`: the contact's email address is no longer the one the artist approved (amended 2026-12-30) | artist (correcting or merging the contact), worker |

This refines CLAUDE.md §4 with two states:

- **`sending`.** The worker claims a message with `UPDATE … SET state = 'sending' WHERE id = $1 AND state = 'queued' RETURNING`. Only one worker can win. If a job later finds a message still in `sending`, the earlier attempt may or may not have reached the SMTP server. The job then **does not resend**. It marks the message `failed` with `error_code = 'delivery_unknown'` for the artist to check. Delivering twice is worse than asking once.
- **`cancelled`.** For messages removed before sending. Nothing ever moves out of `sent`, `failed` or `cancelled` automatically. A retry after `failed` goes back to `draft` and needs a new, explicit artist approval.

Replies and opt-outs are recorded separately (`reply`, `suppression`) and never change a message's state by themselves. The opt-out check right before delivery, in the send job and when the artist copies an assisted message, cancels a message that has not left yet (`suppress`). The transition rules are a pure function in `src/server/domain/message-state.ts` with an exhaustive test, and the `message_state` and `transition_actor` enums are built from its lists.

### 5. Listening links, sessions and events

- **Tokens exist only in delivered messages.** As PROJECT_CONTEXT §6 requires, the token is generated at the last possible moment, inside the send job for email, or when the artist clicks "Copy message" in the assisted queue. Only its hash is stored. Previews before approval show the real message with the token masked (`…/l/••••••••`).
  - Token hashes live in `listen_link_token` (`token_hash` unique, `listen_link_id`, `message_id`, `issued_at`), one row per issued token. A later message to the same recipient (a follow-up, a retry, a second copy of an assisted message) adds a token and never replaces one, so the listening and opt-out links in every email already delivered keep working (amended 2026-12-16, migration 0011: replacing the hash broke the first email's opt-out link once a follow-up went out).
  - The first token sets the link's expiry; later tokens never extend it, and an expired or revoked link gets no new token (the send fails with `link_expired` or `link_revoked`).
- **Sessions.** The page response includes a signed session id: an HMAC of `(link id, random id, issued at)` under an HKDF sub-key. The `listen_session` row is created on the first beacon that carries a valid signature, a visible tab and a user agent that is not a known bot. Link scanners that only `GET` the page leave no rows (ADR-0002).
- **Events.** The page aggregates player events in the browser (the widget fires every ~19 ms) and sends batches with the session's cumulative listened time and crossed milestones, plus a final one through `navigator.sendBeacon` on `pagehide`. The server:
  - rejects impossible sequences (milestones without `play_start`, more listened time than wall-clock time since the session started),
  - records `play_start` only once the session's accepted listened time on the track is more than 5 seconds (note of 2026-12-22 below),
  - inserts milestone events (duplicates removed by the unique index),
  - raises `listen_session.listened_ms` only upward, capped at the track duration plus 10 %,
  - updates the link aggregates in the same transaction.
- **The artist's own visits** (valid LinkTrack session cookie) never create sessions.
- **`ip_hash`** is an HMAC of the IP under a key derived from `ENCRYPTION_KEY` and the current UTC date. Hashes cannot be linked across days and are never reversible. No raw IPs.

### 6. Opt-out and suppression

- One-click unsubscribe (`List-Unsubscribe`, `List-Unsubscribe-Post`) and the opt-out link on the listening page write a `suppression` row for that contact's identifiers on every channel where they are known (email, SoundCloud URL, Trackstack inbox). This honours "opt-outs apply on every channel".
- Suppression is checked when recipients are selected (an opted-out contact cannot be added), at approval, and again inside the send job just before delivery. That last check catches opt-outs that arrive while a campaign is queued. For SoundCloud and Trackstack, the send-by-hand list checks again when the artist copies a message and when they mark it as sent (2026-12-17).
- Suppression rows hold the identifier encrypted plus its blind index. They are **kept when the contact is erased**, because keeping someone's objection is the minimum needed to honour it. They are only usable for matching, never shown as a list of emails.
- An identifier added to a contact after they opted out joins the list when the contact is next edited, merged or erased, so dropping the identifier they opted out with never undoes the objection (2026-12-24). This needs the contact's own opt-out: a `contact.opted_out` audit entry for that contact, or a listed email address or SoundCloud profile, which are unique in a workspace. A listed Trackstack inbox, Instagram account or WhatsApp number can be shared, so on its own it blocks a contact only while they have it and adds nothing else to the list. Those audit entries must therefore be kept as long as the workspace. A merge uses the same rule for each of the two contacts. The artist's own `do_not_contact` flag is never turned into a suppression row.
- When both contacts of a merge were in one campaign, the other's entry stays there without a contact, so nothing is sent through it. `campaign_recipient.merged_contact_id` keeps whose entry it is (migration `0055`, 2026-12-24): an opt-out from a message it already got covers that address and the kept contact, a later merge moves it along, and erasing the contact erases the entry too. Merges made before had no such trace. A migration links their entries where the merge's `contact.merged` audit entry leaves no doubt: the entry was last changed within 30 seconds after that merge began and before any later one, the merge left exactly as many entries as are found for it, and so did every merge in a row before it with no pause of more than 10 minutes (merges can overlap, and a missing entry would then move the count along), and the person it kept, followed through later merges, still has an entry in that campaign. The others stay as they are: their opt-out covers only the address on the message, and erasing the contact does not reach them. That includes entries whose kept contact was itself erased before the migration, and entries changed since the merge.
- **Opting out after erasure** (maintainer decision, 2026-12-24; migration `0056`). An email that already went out keeps its working opt-out link after its contact is erased, so the erasure keeps one-way codes of the addresses for it:
  - *What:* `erased_address` holds, per listening link, the channel and an HMAC-SHA256 of each address the opt-out has to cover: the ones that link's messages went to, and the contact's other current identifiers that something was delivered to. No name, address, contact id, date or encrypted value. Only for messages that arrived or may have (`mayHaveArrived`), and not for an address that is on the opt-out list already.
  - *Catalog page* (2026-12-24, #122; migration `0058`): the contact's `catalog_link` is deleted with everything it recorded, so the page, its tracks and its audio are gone at once. For the opt-out, `erased_address` also holds rows with `catalog_token_hash`, the SHA-256 of the token, in place of a listening link (exactly one is set). They cover every address the contact's messages went to, also a former one: nothing says which of the messages carried the link. An opt-out on that page while the contact exists covers the same, with their current addresses (2026-12-24, #137). This has a cost: if a former address now belongs to another contact, such as a shared label inbox, that contact is blocked too, and the artist cannot undo it. Missing an address the person reads would be worse. The rows go with the opt-out, and with them the last trace of the token. Nothing is kept when no message arrived (a link the artist only copied). Contacts erased before migration `0058` left no token, so their catalog links cannot opt out.
  - *Catalog links that were replaced or merged* (2026-12-24, #122; migration `0058`): `catalog_former_token` keeps the SHA-256 of a token replaced with "Make a new link", and of every token of a contact merged into another, with the contact it now stands for. The page stays closed for them; only the opt-out reads the table. The rows go with the contact, and an erasure keeps their hashes in `erased_address` like the current one. Tokens replaced, and contacts merged, before migration `0058` left no hash, so those links cannot opt out: the opt-out page still answers them like every other link.
  - *Assisted channels:* the artist opens the contact's current profile, which can differ from the one written on the message. `message.opened_addresses` keeps where "Open profile" led at each copy and at "Mark as sent", and opt-outs cover those, not `to_address`. A message copied but never marked as sent also counts the contact's latest profile. Messages copied before migration `0056` count both the written profile and the one current at the migration. LinkTrack cannot see the artist go to another profile by hand.
  - *Key:* the address is not kept, so the code could not be recomputed after a rotation of `ENCRYPTION_KEY`. It is keyed with a random key per workspace (`erased_address_key`), and only that key is encrypted and rotated.
  - *Before an opt-out* no check reads the table: it blocks nobody and shows nowhere.
  - *On an opt-out* the codes move to `suppression`, with `value_encrypted` null, and are deleted here, also for the person's other links. An opt-out that names the address itself, such as through a newer link after the person was added again, deletes its codes too. From then on they match like any other entry, so a queued message to that address is cancelled and the person added again is opted out.
  - *Confirmation* (2026-12-27, #184): the listening page of someone who opted out says so. It trusts only what the person did with a link of their own: a `contact.opted_out` audit entry with the actor `recipient` for the contact, or for one merged into it. A listed address is not enough, also not an email, which can have moved from someone else; the artist then reads that the address opted out. Blocking still uses the stricter rule above. Without a contact it is the same entry for the campaign entry: an erasure writes it for each entry of someone who had opted out, and an opt-out afterwards also when no code was left to move. These entries hold no contact data.
  - *How long:* until the opt-out, or until the listening link is deleted (cascade); a catalog's codes have no link left to go with, so until the opt-out or the end of the workspace. Opt-out links never expire on their own, and a campaign with sent messages cannot be deleted in the app, so in practice that is the life of the workspace.
  - *Limits:* a code hides the address from a reader of the database, not from someone who also has `ENCRYPTION_KEY`: they can decrypt the workspace's key and test whether a guessed address has a code. An address has the same code on each of its links, which the lookup and the deletion above need, so the database shows that those links went to one person. The codes carry no date, but the erasure still updates `updated_at` on the recipient and its messages, which matches the time of the `contact.erased` audit entry; that entry holds only the id of the deleted contact.

### 7. Erasure, export and retention

- **Contact erasure** deletes the contact and its personal data:
  - `campaign_recipient.contact_id` and `merged_contact_id` become null, and `display_name_snapshot` is cleared,
  - `message.to_address`, `opened_addresses`, `subject` and `body` are cleared,
  - `reply.snippet` is deleted, and `feedback` comment and credit fields are deleted,
  - listening sessions are deleted.

  Anonymous counts on `listen_link` and the message states remain, so campaign totals stay correct. An `audit_log` row records the erasure without the contact's data.
- **Contact export** produces JSON with the contact, every message sent to them, their listening sessions and events, their feedback and replies.
- **Retention.** ~~A daily worker job deletes `listen_event` and `listen_session` rows older than `raw_event_retention_days`. The aggregates on `listen_link` stay.~~ Never built, and replaced on 2026-12-24: listening history stays until the artist deletes it (see the note at the end).

### 8. Main indexes

Besides primary keys and the unique constraints above:

- `(workspace_id, archived_at)` on `track`, `contact`, `campaign`;
- GIN on `contact.tags`;
- `(workspace_id, campaign_id)` on `campaign_recipient`;
- `(workspace_id, state)` on `message`;
- `(channel_account_id, sent_at)` on `message`;
- `smtp_message_id` on `message`, for reply matching;
- `contact_id` on `campaign_recipient` and `track_id` on `track_asset`, for the foreign keys;
- `(listen_link_id, started_at)` and `(workspace_id, started_at)` on `listen_session`, the second for reading a workspace's visits by date;
- `(listen_session_id, created_at)` on `listen_event`;
- `(message_id, created_at)` on `message_transition` and `(message_id, received_at)` on `reply`;
- `(workspace_id, created_at)` on `audit_log`.

## Consequences

- The database itself prevents cross-workspace references, and repository tests check reads. Contributors write queries through repositories only.
- A database dump without `ENCRYPTION_KEY` reveals no asset URL, mail password, listening token or suppressed address. It does reveal contacts' names and emails, which must stay queryable in plain text.
- **SoundCloud-hosted audio cannot be revoked per recipient.** The widget src exposes the track's single secret token to every listener. Revoking a LinkTrack link closes the page, but anyone who copied the SoundCloud URL can still listen on SoundCloud. The UI must say so, and only "reset secret link" on SoundCloud closes it for everyone. Per-recipient control comes with first-party audio (Phase 3) or the Dropbox proxy (decision 1 below).
- Masked previews are a small departure from "exactly as delivered". Everything except the token is exact.
- The two extra message states (`sending`, `cancelled`) and the "unknown outcome means ask, never resend" rule make sending safe to retry. In rare crashes the artist confirms a message by hand.
- Erasure keeps campaign numbers honest and keeps nothing readable about the person. What stays is there for their opt-out: the opt-out list's entries, encrypted, and the codes of §6. Both are still pseudonymous personal data, not anonymous (limits in §6).

## Alternatives considered

- **Postgres row-level security for workspaces.** Strong, but it needs a per-transaction setting through the pool and makes Drizzle queries and migrations harder to reason about. Composite foreign keys plus repository tests give most of the protection now. Revisit for a hosted multi-user version.
- **Storing the listening token encrypted** so the artist can copy a link again. It is simpler UX, but it breaks the hash-only rule, and a leak of the database plus key would expose every live link.
- **Contact deletion by cascade.** Simpler, but campaign statistics would silently change, and opt-outs would be lost with the contact.
- **One row per `PLAY_PROGRESS`.** Hundreds of rows per listen, and no better accuracy than client-side aggregation with server-side plausibility checks.
- **Tags in their own table.** A `text[]` with a GIN index covers filtering and is far simpler for CSV import. Revisit if tags gain colours or descriptions.

## Decisions on the open questions (maintainer, 2026-12-15)

1. **Dropbox audio is proxied through LinkTrack.** `/l/{token}/audio` fetches the Dropbox file server-side and passes `Range` through. The Dropbox link never reaches the browser, revoking a LinkTrack link really stops playback, and downloads use short-lived signed URLs (CLAUDE.md §10). The cost is the instance's own bandwidth; Dropbox counts the traffic either way. The real-file Dropbox spike must pass before the proxy is built.
2. **Account recovery is a command:** `pnpm auth:reset-password <email>`, with a Docker equivalent, for self-hosters with shell access. There is no instance-wide mail sender, so reset by email waits until one exists.
3. **Defaults:** link expiry 30 days, daily cap 50, pacing 30–90 s. All are configurable.
4. **One channel per contact per campaign.** A second channel for the same person is a second campaign, so the artist sees it as a separate send. *Replaced on 2026-12-17 by the maintainer:* the artist can add the same contact on email, SoundCloud and Trackstack in one campaign. Each channel is its own campaign recipient with its own message, listening link and stats (migration `0015_recipient_per_channel`).

## Refinements made while writing the migration

- **No `ON DELETE SET NULL` on `campaign_recipient.contact_id`.** On a composite foreign key it would null `workspace_id` too. The key now blocks deleting a referenced contact, and erasure clears the reference explicitly in the same transaction, which also keeps erasure a deliberate act.
- **Added** `track.duration_seconds` (to cap listening time), `listen_link.token_issued_at`, separate enums where the allowed values differ (`delivery_channel` and `suppression_channel`, `transition_actor` and `audit_actor`), IMAP settings that are all present or all absent, and the extra indexes in §8.

## Addition of 2026-12-20: releases (migration `0035_releases`)

An EP or album is a `release` (a title) with `release_track` rows (`position` 1 to 20, at most 20 tracks, each once). Tracks are only referenced, so they stay unchanged and may be on several releases.

- **A campaign has one subject.** `campaign.track_id` became nullable beside a new `campaign.release_id`, and a check allows exactly one of them. Lists left-join both and show the title of whichever is there (`repositories/campaign-subject.ts`).
- **One link per recipient, as before.** `listen_link` keeps the totals, so every list, filter and limit that reads a link works for both kinds. What each track did is in `listen_link_track` (per link) and `listen_session_track` (per visit, with the heard parts). Single-track links have no such rows: their numbers stay where they always were, so nothing had to be copied or recomputed.
- **Events name their track.** `listen_event.track_id` is null for the page and for single-track links. "Once per session" is now two partial unique indexes: one for events without a track, with the old meaning, and one per session and track.
- **Feedback stays one row per link**, with an optional `favorite_track_id`.
- **Marks needed no change:** `download_mark` was already unique per link and track.

`src/server/db/releases-migration.int.test.ts` writes a campaign, link, visits, feedback and a mark in the shape before the migration, migrates, and checks that every value is still there, that the report, Sent and heat map read the same, and that the link already sent still opens and goes on counting.

Alternatives considered:

- **Treat every campaign as a release of one track.** One code path, but it rewrites every existing row and puts a join between each link and its numbers.
- **One link per track and recipient.** The old tables would do, but people would get up to 20 links and one play limit would become 20.
- **Copy the track list into the campaign when it is sent.** Sent links would never change, but a fixed typo or a replaced track would not reach anyone.

## Note of 2026-12-22: a play needs more than 5 seconds (migration `0048_play_needs_five_seconds`)

The maintainer decided that, everywhere in LinkTrack, a listen is a play only after more than 5 seconds of real listening. The rule lives in one place, `src/server/domain/listening/play.ts`. Rather than a new column or a query-time filter on every count, `play_start` itself now means "a play": the page sends it once it has heard more than 5 seconds of the track, and `planBeacon` re-checks it against the listened time it accepted. Every count built on `play_start` or on the `plays` totals therefore follows the rule with no change of its own.

A query-time rule over `listen_session.listened_ms` was considered and rejected: sessions are deleted by retention while the link totals stay, so older plays could not be recounted that way. Existing data is corrected once instead: the migration removes `play_start` events of visits with 5 seconds or less on that track, unless the visit reached a depth milestone, lowers `plays` on `listen_link` and `listen_link_track` by what it removed (never recounting, for the same retention reason), and clears those visits' heat-map parts. Listened time is left as it is.

## Note of 2026-12-24: listening history is kept (#110)

The maintainer decided that `listen_event` and `listen_session` rows stay until the artist deletes them. The daily deletion job of §7 was never built, so nothing changes in the app. The public privacy text already says that data stays until the artist deletes it.

- **Why:** Home counts dates from single events (`docs/PROJECT_CONTEXT.md`, Home squares). Deleting old ones would make earlier periods count too few, with no sign of it.
- **What still deletes them:** erasing a contact, deleting a track of a release, and deleting the workspace.
- **What stays in the schema:** `workspace.raw_event_retention_days` is not read anywhere. Dropping it needs a migration for no gain, and it would be needed again if this is ever reversed. The totals on `listen_link` still never depend on single events.
- **Privacy:** a visit holds no raw IP address, only a hash under a key that changes daily, and a coarse device class (ADR-0002).

## Addition of 2026-12-27: page versions (migration `0064_page_versions`)

Issue #169: DJs, labels, producers and press can get a listening page with other words. The behaviour is in `docs/PROJECT_CONTEXT.md` §4.

- **`page_version`** has `workspace_id`, `name`, `roles` (`contact_role[]`), `words` (`jsonb`), `position` and the timestamps, with `unique (workspace_id, id)` so later tables can reference it within one workspace. It goes with the workspace.
- **`listening_words` stays the normal page.** No row moves, so nothing changes for pages without versions, and the normal page can never be deleted or run out of roles.
- **A role is on one version at most.** Postgres has no unique constraint across the items of arrays in different rows. A table with one row per role would give one, but it makes every read and save touch two tables for at most five versions. Every write goes through `storePageVersion`, which locks the workspace row first and then checks the roles and the limit. `position` is only the order in the settings.
- **The version is not stored with a link or an answer.** The contact's role picks it when the page opens. A choice for one person in a campaign wins over the role (addition of 2026-12-29, below).
- **`will_play` and `rating` keep one meaning,** because versions cannot rename their questions or the heading above the stars. A comment can answer another question on every version, so `feedback.comment_question` (nullable text, migration `0065_comment_question`, #208) keeps the text it was given under. It is a copy and not a reference: changing the words later does not change what someone answered. Answers to a version's own questions (below) never write to these columns.

## Addition of 2026-12-28: own questions on page versions (migration `0066_own_questions`)

- **Questions are JSON on the version** (`page_version.questions`, with `asks_will_play` beside it), not a `page_question` table as issue #169 sketched. There are at most three, they are always read and saved with their version, and one row keeps the check for changes from another window simple. Nothing needs to point at a question, because an answer carries its own copy. They are checked with Zod on the way in and out.
- **`feedback_answer`** has `workspace_id`, `feedback_id`, `kind`, `question`, `answer` and the timestamps, one row per question a person answered. `unique (feedback_id, kind, question)`: the text is what makes a question, so a reworded one gets a row of its own and the old answer stays as it was given. The composite key to `feedback` keeps it in one workspace, and it goes with the feedback, the link and the workspace. For a contact that is erased the feedback row stays for the totals, so erasing deletes these rows itself.
- **The feedback row is still one per link.** The first own answer creates it, so "gave feedback" needs no second rule. `will_play`, `rating` and the comment keep their columns and their meaning.
- **Rejected: a question id in the answer.** It would survive a new wording, which is what must not happen: "yes" to "Would you like to sign it?" is not a "yes" to what the artist writes there next.

## Addition of 2026-12-29: a page for one person, and parts to leave out (migration `0070_page_for_one_person`)

- **`campaign_recipient.page_version_id`** (nullable, composite key to `page_version`) is the version picked for one person in one campaign, and **`normal_page`** picks the page without a version. Neither set means "by role"; a check refuses both. The contact keeps its role, so other campaigns are not touched.
- **Deleting a version clears the choice first,** in the same transaction and under a lock on the version. `on delete set null` would also clear `workspace_id`, which is part of the key.
- **`page_version.hides`** (`text[]`, checked against `highlight`, `about` and `links`) lists what the page leaves out. It names what is hidden, not what is shown, so versions from before show everything. The privacy notice and the opt-out are not in the list and cannot be left out.
