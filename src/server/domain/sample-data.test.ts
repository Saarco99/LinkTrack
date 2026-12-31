import { describe, expect, it } from "vitest";
import {
  normalizeEmail,
  normalizeSoundCloudUrl,
  normalizeTrackstackInboxUrl,
} from "./contacts/normalize";
import { buildHeatMap } from "./listening/heat-map";
import { COMPLETE_LISTENED_RATIO } from "./listening/depth";
import { planHeard } from "./listening/heard";
import {
  SAMPLE_CONTACTS,
  SAMPLE_EMAIL_DOMAIN,
  SAMPLE_RECIPIENTS,
  SAMPLE_TRACK_DURATION_SECONDS,
  hoursAfter,
  linkTotals,
  sentAtFor,
  sentTransitions,
  sessionEvents,
  sessionHeard,
  transitionTimes,
  type SampleRecipient,
} from "./sample-data";

const NOW = new Date("2026-12-19T15:30:00.000Z");
const TRACK_MS = SAMPLE_TRACK_DURATION_SECONDS * 1000;

function recipient(key: string): SampleRecipient {
  const found = SAMPLE_RECIPIENTS.find((entry) => entry.contactKey === key);
  if (!found) throw new Error(`no sample recipient ${key}`);
  return found;
}

describe("sample contacts", () => {
  it("are about eight fictional people on all three channels", () => {
    expect(SAMPLE_CONTACTS).toHaveLength(8);
    const channels = new Set(SAMPLE_CONTACTS.map((contact) => contact.channel));
    expect(channels).toEqual(new Set(["email", "soundcloud", "trackstack"]));
    expect(new Set(SAMPLE_CONTACTS.map((contact) => contact.key)).size).toBe(8);
  });

  it("only use example.com addresses and sample-prefixed profiles", () => {
    for (const contact of SAMPLE_CONTACTS) {
      switch (contact.channel) {
        case "email": {
          expect(contact.address.endsWith(`@${SAMPLE_EMAIL_DOMAIN}`)).toBe(true);
          const result = normalizeEmail(contact.address);
          expect(result.ok && result.value.normalized).toBe(contact.address);
          break;
        }
        case "soundcloud": {
          expect(contact.address).toContain("/linktrack-sample-");
          const result = normalizeSoundCloudUrl(contact.address);
          expect(result.ok && result.value).toBe(contact.address);
          break;
        }
        case "trackstack": {
          expect(contact.address).toContain("/linktrack-sample-");
          const result = normalizeTrackstackInboxUrl(contact.address);
          expect(result.ok && result.value).toBe(contact.address);
          break;
        }
      }
    }
  });

  it("each get the campaign once", () => {
    const keys = SAMPLE_RECIPIENTS.map((entry) => entry.contactKey);
    expect(new Set(keys)).toEqual(new Set(SAMPLE_CONTACTS.map((contact) => contact.key)));
    expect(keys).toHaveLength(SAMPLE_CONTACTS.length);
  });
});

describe("sample campaign activity", () => {
  it("covers opens, plays, full listens, feedback, one reply and one opt-out", () => {
    const totals = SAMPLE_RECIPIENTS.map((entry) => linkTotals(entry, sentAtFor(entry, NOW)));
    expect(totals.filter((total) => total.firstViewedAt !== null).length).toBe(7);
    expect(totals.filter((total) => total.plays > 0).length).toBe(5);
    expect(totals.filter((total) => total.completedAt !== null).length).toBe(2);
    expect(totals.filter((total) => total.soundcloudOpenedAt !== null).length).toBe(1);
    const withFeedback = SAMPLE_RECIPIENTS.filter((entry) => entry.feedback);
    expect(withFeedback.length).toBeGreaterThanOrEqual(2);
    expect(withFeedback.some((entry) => entry.feedback?.comment !== null)).toBe(true);
    expect(SAMPLE_RECIPIENTS.filter((entry) => entry.reply)).toHaveLength(1);
    expect(SAMPLE_RECIPIENTS.filter((entry) => entry.optOutAfterHours !== undefined)).toHaveLength(
      1,
    );
  });

  it("happens in the past, after each message went out", () => {
    for (const entry of SAMPLE_RECIPIENTS) {
      const sentAt = sentAtFor(entry, NOW);
      expect(sentAt.getTime()).toBeLessThan(NOW.getTime());
      for (const session of entry.sessions) {
        const startedAt = hoursAfter(sentAt, session.afterHours);
        expect(startedAt.getTime()).toBeGreaterThan(sentAt.getTime());
        for (const event of sessionEvents(session, startedAt)) {
          expect(event.at.getTime()).toBeLessThan(NOW.getTime());
        }
      }
      const totals = linkTotals(entry, sentAt);
      if (totals.lastActivityAt)
        expect(totals.lastActivityAt.getTime()).toBeLessThan(NOW.getTime());
    }
  });
});

describe("honest metrics in sample sessions", () => {
  it("never counts an open without play as a play", () => {
    const totals = linkTotals(recipient("zsofi"), sentAtFor(recipient("zsofi"), NOW));
    expect(totals.firstViewedAt).not.toBeNull();
    expect(totals.plays).toBe(0);
    expect(totals.maxDepthPercent).toBe(0);
  });

  it("counts a SoundCloud press as an open, never a play", () => {
    const entry = recipient("javi");
    const sentAt = sentAtFor(entry, NOW);
    const session = entry.sessions[0]!;
    expect(sessionEvents(session, sentAt).map((event) => event.type)).toEqual(["soundcloud_open"]);
    const totals = linkTotals(entry, sentAt);
    expect(totals.soundcloudOpenedAt).not.toBeNull();
    expect(totals.plays).toBe(0);
    expect(totals.listenedMs).toBe(0);
  });

  it("reaches a milestone only with that much listened time", () => {
    const entry = recipient("henrik");
    const sentAt = sentAtFor(entry, NOW);
    const session = entry.sessions[0]!;
    const types = sessionEvents(session, sentAt).map((event) => event.type);
    expect(types).toEqual(["page_view", "play_start", "progress_25", "progress_50"]);
    expect(linkTotals(entry, sentAt).maxDepthPercent).toBe(55);
  });

  it("only marks a full listen when 90 % of the track played", () => {
    for (const entry of SAMPLE_RECIPIENTS) {
      const totals = linkTotals(entry, sentAtFor(entry, NOW));
      const longest = Math.max(0, ...entry.sessions.map((session) => session.listenedMs));
      expect(totals.completedAt !== null).toBe(longest >= TRACK_MS * COMPLETE_LISTENED_RATIO);
      expect(totals.maxDepthPercent === 100).toBe(totals.completedAt !== null);
    }
  });

  it("hears only parts a real listening page could have reported", () => {
    for (const session of SAMPLE_RECIPIENTS.flatMap((entry) => entry.sessions)) {
      const heard = sessionHeard(session);
      if (session.listenedMs === 0) {
        expect(heard).toBeNull();
        continue;
      }
      // The server's own check accepts the map as it is.
      expect(
        planHeard(heard ?? [], {
          played: true,
          reportedListenedMs: session.listenedMs,
          wallClockMs: session.listenedMs,
          trackDurationMs: TRACK_MS,
          storedWeightMs: 0,
        }),
      ).toEqual(heard);
    }
  });

  it("gives the heat map enough people to show, and a break heard twice", () => {
    const map = buildHeatMap({
      durationMs: TRACK_MS,
      sessions: SAMPLE_RECIPIENTS.flatMap((entry) =>
        entry.sessions.map((session) => ({
          personKey: entry.contactKey,
          runs: sessionHeard(session) ?? [],
        })),
      ),
    });
    if (map.kind !== "ready") throw new Error(map.kind);
    expect(map.listeners).toBe(5);
    expect(map.mostReplayed?.replayers).toBe(2);
    expect(map.mostReplayed?.startMs).toBeGreaterThan(170_000);
    expect(map.mostReplayed?.endMs).toBeLessThan(230_000);
  });

  it("counts one play per session that listened for more than five seconds", () => {
    const entry = recipient("johan");
    const totals = linkTotals(entry, sentAtFor(entry, NOW));
    expect(totals.sessions).toBe(2);
    expect(totals.plays).toBe(2);
    expect(totals.listenedMs).toBe(
      entry.sessions.reduce((sum, session) => sum + session.listenedMs, 0),
    );
  });

  it("keeps each session within the per-session listening cap", () => {
    for (const entry of SAMPLE_RECIPIENTS) {
      for (const session of entry.sessions) {
        expect(session.listenedMs).toBeLessThanOrEqual(TRACK_MS * 1.1);
      }
    }
  });
});

describe("sample message history", () => {
  it("follows the real state machine to sent, approved by the artist", () => {
    expect(sentTransitions("email").map((record) => record.toState)).toEqual([
      "draft",
      "approved",
      "queued",
      "sending",
      "sent",
    ]);
    expect(sentTransitions("soundcloud").map((record) => record.toState)).toEqual([
      "draft",
      "approved",
      "awaiting_manual",
      "sent",
    ]);
    expect(sentTransitions("trackstack")[1]).toMatchObject({ actorKind: "user" });
  });

  it("ends the history at the send time", () => {
    const sentAt = new Date("2026-12-10T10:00:00.000Z");
    const times = transitionTimes(5, sentAt);
    expect(times).toHaveLength(5);
    expect(times.at(-1)).toEqual(sentAt);
    expect(times[0]!.getTime()).toBeLessThan(sentAt.getTime());
  });
});
