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
  it("refuses in production only", () => {
    expect(seedRefusal("production")).toBe("production");
    expect(seedRefusal("development")).toBeNull();
    expect(seedRefusal("test")).toBeNull();
    expect(seedRefusal(undefined)).toBeNull();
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
