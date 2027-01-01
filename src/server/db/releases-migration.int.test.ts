import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { browserHeaders } from "@tests/integration/listening-fixtures";
import { applyMigrations, recreateTestDatabase } from "@tests/support/database";
import { signListenSession } from "@/server/crypto/listening";
import { generateListenToken } from "@/server/crypto/tokens";
import { getCampaignReport } from "@/server/repositories/campaign-report";
import { getCampaign, listCampaigns } from "@/server/repositories/campaigns";
import { listHeardSessions } from "@/server/repositories/heat-map";
import { listSentMessages } from "@/server/repositories/sent";
import { acceptBeacon, loadListeningPage } from "@/server/services/listening";
import { db, getPool } from "./client";
import { listenLink } from "./schema";

// This file owns a database of its own, so the suite's stays complete. The
// address is swapped before anything reads the environment.
const url = vi.hoisted(() => {
  const target = new URL(process.env.DATABASE_URL ?? "");
  target.pathname = target.pathname.replace(/_test$/, "_upgrade_test");
  process.env.DATABASE_URL = target.toString();
  return target.toString();
});

const MIGRATIONS = path.resolve("src/server/db/migrations");
const LAST_BEFORE_RELEASES = "0034_sample_data";

/** The migrations as they were before releases existed. */
function migrationsBeforeReleases(): string {
  const folder = mkdtempSync(path.join(tmpdir(), "linktrack-migrations-"));
  cpSync(MIGRATIONS, folder, { recursive: true });
  const journalPath = path.join(folder, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: { tag: string }[] };
  const last = journal.entries.findIndex((entry) => entry.tag === LAST_BEFORE_RELEASES);
  journal.entries = journal.entries.slice(0, last + 1);
  writeFileSync(journalPath, JSON.stringify(journal));
  return folder;
}

const ids = {
  workspace: randomUUID(),
  track: randomUUID(),
  contact: randomUUID(),
  campaign: randomUUID(),
  recipient: randomUUID(),
  message: randomUUID(),
  link: randomUUID(),
  mark: randomUUID(),
};
const { token, hash } = generateListenToken();
const renderedAt = new Date(Date.now() - 10 * 60_000);
const sid = signListenSession(ids.link, renderedAt);
const sessionId = sid.split(".")[0] ?? "";

const TABLES = [
  "contact",
  "track",
  "campaign",
  "campaign_recipient",
  "message",
  "listen_link",
  "listen_link_token",
  "listen_session",
  "listen_event",
  "feedback",
  "download_mark",
] as const;
type Snapshot = Record<string, Record<string, unknown>[]>;

async function snapshot(): Promise<Snapshot> {
  const rows: Snapshot = {};
  for (const table of TABLES) {
    rows[table] = (await getPool().query(`select * from "${table}" order by 1`)).rows as Record<
      string,
      unknown
    >[];
  }
  return rows;
}

/** A sent single-track campaign with a play, feedback and a download, written before releases. */
async function insertOldRows() {
  const pool = getPool();
  const insert = (table: string, values: Record<string, unknown>) => {
    const columns = Object.keys(values);
    return pool.query(
      `insert into "${table}" (${columns.map((name) => `"${name}"`).join(", ")})
       values (${columns.map((_, index) => `$${index + 1}`).join(", ")})`,
      Object.values(values),
    );
  };
  const workspace_id = ids.workspace;
  await insert("workspace", { id: workspace_id, name: "Nova Lights" });
  await insert("artist_profile", { workspace_id, display_name: "Nova Lights" });
  await insert("track", {
    id: ids.track,
    workspace_id,
    title: "Night Drive",
    version: "Extended Mix",
    duration_seconds: 300,
  });
  await insert("contact", {
    id: ids.contact,
    workspace_id,
    name: "Avery Quinn",
    email: "avery@example.com",
    email_normalized: "avery@example.com",
    timezone: "Europe/Berlin",
  });
  await insert("campaign", {
    id: ids.campaign,
    workspace_id,
    track_id: ids.track,
    name: "Night Drive promo",
    link_expiry_days: 30,
    allow_download: true,
  });
  await insert("campaign_recipient", {
    id: ids.recipient,
    workspace_id,
    campaign_id: ids.campaign,
    contact_id: ids.contact,
    channel: "email",
    display_name_snapshot: "Avery Quinn",
  });
  await insert("message", {
    id: ids.message,
    workspace_id,
    campaign_recipient_id: ids.recipient,
    state: "sent",
    subject: "Night Drive",
    body: "Hi {{listen_link}}",
    approved_at: renderedAt,
    queued_at: renderedAt,
    sent_at: renderedAt,
  });
  await insert("listen_link", {
    id: ids.link,
    workspace_id,
    campaign_recipient_id: ids.recipient,
    token_issued_at: renderedAt,
    expires_at: new Date(Date.now() + 86_400_000),
    allow_download: true,
    play_limit: 5,
    first_viewed_at: renderedAt,
    last_activity_at: renderedAt,
    sessions: 1,
    plays: 1,
    max_depth_percent: 50,
    listened_ms: 160_000,
    downloads: 1,
  });
  await insert("listen_link_token", {
    workspace_id,
    listen_link_id: ids.link,
    token_hash: hash,
    message_id: ids.message,
    issued_at: renderedAt,
  });
  await insert("listen_session", {
    id: sessionId,
    workspace_id,
    listen_link_id: ids.link,
    started_at: renderedAt,
    listened_ms: 160_000,
    heard: JSON.stringify([[0, 160_000, 1]]),
    last_seen_at: renderedAt,
  });
  for (const type of ["page_view", "play_start", "progress_25", "progress_50", "download"]) {
    await insert("listen_event", { workspace_id, listen_session_id: sessionId, type });
  }
  await insert("feedback", {
    workspace_id,
    listen_link_id: ids.link,
    rating: 4,
    will_play: "yes",
    comment: "Warm low end",
  });
  await insert("download_mark", {
    id: ids.mark,
    workspace_id,
    listen_link_id: ids.link,
    track_id: ids.track,
    mark: "0123456789abcdef0123456789abcdef",
    first_downloaded_at: renderedAt,
  });
}

/**
 * Values that a later migration changes: 160 of 300 seconds, not the milestone
 * (0067), and no time zone is kept for a contact (0078).
 */
const CORRECTED: Record<string, Record<string, unknown>> = {
  contact: { timezone: null },
  listen_link: { max_depth_percent: 53 },
};

/** Added columns that start with a value other than null. */
const ADDED_DEFAULTS: Record<string, unknown> = {
  // No platform had a text of its own.
  channel_texts: {},
  from_pool: false,
  release_thanks: false,
  normal_page: false,
};

let before: Snapshot;
let after: Snapshot;

beforeAll(async () => {
  const folder = migrationsBeforeReleases();
  try {
    await recreateTestDatabase(url, "_test");
    await applyMigrations(url, folder);
    await insertOldRows();
    before = await snapshot();
    await applyMigrations(url);
    after = await snapshot();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

describe("campaigns from before releases, after the migration", () => {
  it("keeps every row and value but the corrected ones, and only adds empty columns", () => {
    const added: Record<string, string[]> = {};
    for (const table of TABLES) {
      const old = before[table] ?? [];
      const now = after[table] ?? [];
      expect(old.length, table).toBeGreaterThan(0);
      expect(now, table).toHaveLength(old.length);
      for (const [index, row] of old.entries()) {
        expect(now[index]).toMatchObject({ ...row, ...CORRECTED[table] });
      }
      const columns = Object.keys(now[0] ?? {}).filter((name) => !(name in (old[0] ?? {})));
      if (columns.length > 0) added[table] = columns;
      for (const row of now) {
        for (const name of columns) expect(row[name], name).toEqual(ADDED_DEFAULTS[name] ?? null);
      }
    }
    expect(added).toEqual({
      // From 0062: nobody had a WhatsApp number.
      // From 0097: nobody had a bell.
      contact: ["whatsapp_number", "bell_since"],
      // From 0050: tracks from before release day have none set, and old
      // campaigns are not thank-you drafts.
      track: ["release_day_set_at", "released_at"],
      campaign: ["release_id", "release_thanks", "channel_texts"],
      // From 0055: whose entry it still is after a merge. None here.
      // From 0070: nobody had a page picked for them.
      campaign_recipient: ["merged_contact_id", "page_version_id", "normal_page"],
      // From 0056: only messages sent by hand go to an opened profile.
      // From 0069: nobody had asked for a delay.
      // From 0079: nobody knows whether the artist wrote an older text.
      message: ["opened_addresses", "send_delay_minutes", "own_text"],
      // From 0061: nobody knows how long the sound of an older visit was.
      listen_session: ["heard_length_ms"],
      listen_event: ["track_id"],
      // From 0065: nobody knows which question an older comment answered.
      feedback: ["favorite_track_id", "comment_question"],
      // From 0036: marks made before short marks keep theirs and get none.
      // From 0049: marks made from a listening link have no catalog link.
      // From 0085: marks made before the pool had downloads are not from there.
      download_mark: ["short_mark", "catalog_link_id", "listener_user_id", "from_pool"],
    });
  });

  it("shows the campaign, its report, Sent and its heat map", async () => {
    expect(await getCampaign(ids.workspace, ids.campaign)).toMatchObject({
      trackId: ids.track,
      releaseId: null,
      trackTitle: "Night Drive",
      trackVersion: "Extended Mix",
    });
    expect((await listCampaigns(ids.workspace)).campaigns).toMatchObject([
      { id: ids.campaign, trackTitle: "Night Drive", isRelease: false },
    ]);
    const report = await getCampaignReport(ids.workspace, ids.campaign);
    expect(report?.messages).toMatchObject([
      {
        recipientName: "Avery Quinn",
        opened: true,
        plays: 1,
        maxDepthPercent: 53,
        completed: false,
        feedbackRating: 4,
        feedbackWillPlay: "yes",
      },
    ]);
    const sent = await listSentMessages(ids.workspace, { page: 1, trackId: ids.track });
    expect(sent.rows).toMatchObject([{ trackTitle: "Night Drive", plays: 1, downloads: 1 }]);
    expect(await listHeardSessions(ids.workspace, { trackId: ids.track })).toEqual([
      { personKey: ids.contact, runs: [[0, 160_000, 1]], lengthMs: null },
    ]);
  });

  it("keeps the sent link working, and goes on counting in the same visit", async () => {
    const page = await loadListeningPage(token, browserHeaders());
    expect(page).toMatchObject({
      firstName: "Avery",
      content: { release: null },
      tracks: [{ trackId: ids.track, title: "Night Drive", willPlay: "yes" }],
      feedback: { rating: 4, willPlay: "yes", comment: "Warm low end" },
    });

    const beacon = {
      sid,
      visible: true,
      events: ["page_view", "play_start", "progress_50", "progress_75"],
      listenedMs: 230_000,
    };
    expect(await acceptBeacon({ token, body: beacon, headers: browserHeaders() })).toBe("recorded");
    const [link] = await db().select().from(listenLink).where(eq(listenLink.id, ids.link));
    expect(link).toMatchObject({
      sessions: 1,
      plays: 1,
      maxDepthPercent: 75,
      listenedMs: 230_000,
      downloads: 1,
    });
    const { rows } = await getPool().query(
      "select type from listen_event where listen_session_id = $1 order by id",
      [sessionId],
    );
    expect(rows.map((row: { type: string }) => row.type)).toEqual([
      "page_view",
      "play_start",
      "progress_25",
      "progress_50",
      "download",
      "progress_75",
    ]);
  });
});
