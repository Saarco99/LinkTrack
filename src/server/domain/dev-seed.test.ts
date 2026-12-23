import { describe, expect, it } from "vitest";
import { parseContactInput } from "./contacts/contact-input";
import {
  SEED_ARTIST,
  SEED_CONTACTS,
  SEED_RECIPIENTS,
  SEED_TRACKS,
  seedRefusal,
  visitBeacons,
} from "./dev-seed";
import { trackInputSchema } from "./tracks";

const TRACK_MS = 384_000;

describe("seedRefusal", () => {
  const local = "http://localhost:3000";

  it("refuses in production", () => {
    expect(seedRefusal({ nodeEnv: "production", appUrl: local })).toBe("production");
    expect(seedRefusal({ nodeEnv: "development", appUrl: local })).toBeNull();
    expect(seedRefusal({ nodeEnv: "test", appUrl: local })).toBeNull();
    expect(seedRefusal({ nodeEnv: undefined, appUrl: local })).toBeNull();
  });

  it("runs only for an app on this computer", () => {
    for (const appUrl of ["http://localhost:3417", "http://127.0.0.1:3000", "http://[::1]:3000"]) {
      expect(seedRefusal({ nodeEnv: "development", appUrl }), appUrl).toBeNull();
    }
  });

  it("refuses a public host, even without NODE_ENV", () => {
    for (const appUrl of [
      "https://linktrack.app",
      "https://staging.example.com",
      "http://203.0.113.7:3000",
      "http://localhost.example.com",
    ]) {
      expect(seedRefusal({ nodeEnv: undefined, appUrl }), appUrl).toBe("not_local");
    }
  });
});

describe("seed data", () => {
  it("uses example.com addresses and seed handles only, and no SoundCloud", () => {
    expect(SEED_ARTIST.email.endsWith("@example.com")).toBe(true);
    for (const entry of SEED_CONTACTS) {
      const parsed = parseContactInput(entry);
      expect(parsed.ok, entry.key).toBe(true);
      if (!parsed.ok) continue;
      const { email, trackstackInboxUrl, instagramHandle, soundcloudUrl } = parsed.contact;
      if (email !== null) expect(email.endsWith("@example.com")).toBe(true);
      if (trackstackInboxUrl !== null) expect(trackstackInboxUrl).toMatch(/\/linktrack-seed-/);
      if (instagramHandle !== null) expect(instagramHandle).toMatch(/^linktrack_seed_/);
      // The worker looks up SoundCloud profile pictures on SoundCloud.
      expect(soundcloudUrl).toBeNull();
    }
  });

  it("has valid tracks", () => {
    for (const { key, ...fields } of SEED_TRACKS) {
      expect(trackInputSchema.safeParse(fields).success, key).toBe(true);
    }
  });

  it("keeps every email in draft, so nothing joins the send queue", () => {
    for (const recipient of SEED_RECIPIENTS) {
      const entry = SEED_CONTACTS.find((candidate) => candidate.key === recipient.contactKey);
      expect(entry, recipient.contactKey).toBeDefined();
      if (entry && "email" in entry) expect(recipient.outcome).toBe("draft");
      if (recipient.outcome !== "sent") expect(recipient.visits).toEqual([]);
    }
    const outcomes = new Set(SEED_RECIPIENTS.map((recipient) => recipient.outcome));
    expect(outcomes).toEqual(new Set(["draft", "approved", "sent"]));
  });
});

describe("visitBeacons", () => {
  it("reports an open only when nothing was heard", () => {
    expect(visitBeacons({ afterHours: 1, mobile: false, listenedMs: 0 }, TRACK_MS)).toEqual({
      events: ["page_view"],
      listenedMs: 0,
      heard: [],
    });
  });

  it("claims only the depth the listened time supports", () => {
    const half = visitBeacons(
      { afterHours: 1, mobile: true, listenedMs: Math.round(TRACK_MS * 0.55) },
      TRACK_MS,
    );
    expect(half.events).toEqual(["page_view", "play_start", "progress_25", "progress_50"]);
    expect(half.heard).toEqual([[0, 211_000, 1]]);

    const whole = visitBeacons(
      { afterHours: 1, mobile: false, listenedMs: TRACK_MS - 2_000 },
      TRACK_MS,
    );
    expect(whole.events).toEqual([
      "page_view",
      "play_start",
      "progress_25",
      "progress_50",
      "progress_75",
      "complete",
    ]);
  });
});
