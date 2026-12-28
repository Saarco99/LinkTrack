import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createTrack, createWorkspace } from "@tests/integration/fixtures";
import { createUser } from "@tests/integration/opt-out-fixtures";
import { generateListenToken } from "@/server/crypto/tokens";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  contact,
  feedback,
  listenLink,
  listenLinkToken,
  message,
  supportEntry,
  trackReportLink,
} from "@/server/db/schema";
import type { DeliveryChannel } from "@/server/db/schema/contacts";
import type { MessageState } from "@/server/domain/message-state";
import { eraseContact } from "@/server/repositories/contacts";
import {
  createSupportEntry,
  deleteSupportEntry,
  listSupportEntries,
  listWillPlaySuggestions,
  updateSupportEntry,
} from "@/server/repositories/support-log";
import { listReportLinks, revokeReportLink } from "@/server/repositories/track-reports";
import { mergeContacts } from "./contact-merge";
import { markContactOptedOut } from "./suppression";
import { buildTrackReport, createReportLink, openTrackReport } from "./track-report";

// Fictional data only: example.com addresses and made-up names (CLAUDE.md §9).

function one<T>(rows: T[]): T {
  const [row] = rows;
  if (!row) throw new Error("insert returned no row");
  return row;
}

async function newContact(workspaceId: string, name: string): Promise<string> {
  const email = `${name.split(" ")[0]?.toLowerCase()}-${randomUUID()}@example.com`;
  return one(
    await db()
      .insert(contact)
      .values({ workspaceId, name, email, emailNormalized: email })
      .returning({ id: contact.id }),
  ).id;
}

async function newCampaign(workspaceId: string, trackId: string): Promise<string> {
  return one(
    await db()
      .insert(campaign)
      .values({ workspaceId, trackId, name: "Promo", linkExpiryDays: 30 })
      .returning({ id: campaign.id }),
  ).id;
}

interface Outcome {
  channel?: DeliveryChannel;
  state?: MessageState;
  plays?: number;
  completed?: boolean;
  soundcloud?: boolean;
  feedback?: {
    rating?: number;
    willPlay?: "yes" | "maybe" | "no";
    comment?: string;
    /** Left out: feedback from before questions were saved. */
    commentQuestion?: string;
    preferredVersion?: string;
    creditName?: string;
    /** A tick from when the form asked about the name only. */
    nameOnly?: boolean;
  };
}

/** One recipient with its first message, link and optional feedback. */
async function deliver(
  workspaceId: string,
  campaignId: string,
  contactId: string,
  outcome: Outcome = {},
): Promise<{ linkId: string }> {
  const database = db();
  const now = new Date();
  const recipientId = one(
    await database
      .insert(campaignRecipient)
      .values({ workspaceId, campaignId, contactId, channel: outcome.channel ?? "email" })
      .returning({ id: campaignRecipient.id }),
  ).id;
  const state = outcome.state ?? "sent";
  await database.insert(message).values({
    workspaceId,
    campaignRecipientId: recipientId,
    toAddress: "someone@example.com",
    state,
    sentAt: state === "sent" ? now : null,
  });
  const linkId = one(
    await database
      .insert(listenLink)
      .values({
        workspaceId,
        campaignRecipientId: recipientId,
        firstViewedAt: outcome.plays || outcome.soundcloud ? now : null,
        soundcloudOpenedAt: outcome.soundcloud ? now : null,
        plays: outcome.plays ?? 0,
        completedAt: outcome.completed ? now : null,
      })
      .returning({ id: listenLink.id }),
  ).id;
  if (outcome.feedback) {
    await database.insert(feedback).values({
      workspaceId,
      listenLinkId: linkId,
      rating: outcome.feedback.rating ?? null,
      willPlay: outcome.feedback.willPlay ?? null,
      comment: outcome.feedback.comment ?? null,
      commentQuestion: outcome.feedback.commentQuestion ?? null,
      preferredVersion: outcome.feedback.preferredVersion ?? null,
      publicCredit: outcome.feedback.creditName !== undefined,
      creditName: outcome.feedback.creditName ?? null,
      publicQuote: outcome.feedback.creditName !== undefined && !outcome.feedback.nameOnly,
    });
  }
  return { linkId };
}

async function seedTrack() {
  const workspaceId = await createWorkspace();
  const userId = await createUser();
  const trackId = await createTrack(workspaceId, "Night Drive");
  const first = await newCampaign(workspaceId, trackId);
  const second = await newCampaign(workspaceId, trackId);
  const mara = await newContact(workspaceId, "Mara Example");
  const ines = await newContact(workspaceId, "Ines Example");
  const juno = await newContact(workspaceId, "Juno Example");
  const kai = await newContact(workspaceId, "Kai Example");
  // Mara got it twice (email and SoundCloud) and agreed to be credited.
  await deliver(workspaceId, first, mara, { plays: 1 });
  await deliver(workspaceId, first, mara, {
    channel: "soundcloud",
    plays: 2,
    completed: true,
    feedback: {
      rating: 5,
      willPlay: "yes",
      comment: "Big tune, playing it Saturday.",
      creditName: "DJ Mara",
    },
  });
  // Ines gave private feedback: her words must never reach the report.
  await deliver(workspaceId, first, ines, {
    plays: 1,
    feedback: { rating: 3, willPlay: "yes", comment: "Private thoughts from Ines." },
  });
  // Juno only pressed the SoundCloud link: an open, never a play.
  await deliver(workspaceId, second, juno, { soundcloud: true });
  // Kai's message is still a draft: not sent, not counted.
  await deliver(workspaceId, second, kai, { state: "draft", plays: 4 });
  return { workspaceId, userId, trackId, mara, ines, juno, kai };
}

describe("track report", () => {
  it("counts people once, from sent messages, with the campaign report's rules", async () => {
    const { workspaceId, trackId } = await seedTrack();
    const report = await buildTrackReport(workspaceId, trackId);
    expect(report?.header).toMatchObject({ title: "Night Drive" });
    expect(report?.summary).toEqual({
      sent: 3,
      played: 2,
      completed: 1,
      feedback: 2,
      willPlay: 2,
      rated: 2,
      averageRating: 4,
    });
    expect(report?.privateFeedback).toBe(1);
  });

  it("names and quotes only people who agreed, and never shows emails", async () => {
    const { workspaceId, trackId, mara, ines } = await seedTrack();
    await createSupportEntry(workspaceId, trackId, {
      contactId: mara,
      kind: "radio",
      outlet: "Late Night Sessions",
      playedOn: "2026-12-12",
      url: "https://radio.example.com/late",
    });
    await createSupportEntry(workspaceId, trackId, {
      contactId: ines,
      kind: "dj_set",
      playedOn: "2026-12-10",
      url: "https://soundcloud.com/handle-of-ines/mix",
    });
    await createSupportEntry(workspaceId, trackId, {
      supporterName: "Typed Example",
      kind: "chart",
      outlet: "Example Top 10",
      playedOn: "2026-12-01",
    });
    const report = await buildTrackReport(workspaceId, trackId);
    expect(report?.supporters).toEqual([
      {
        name: "DJ Mara",
        quote: "Big tune, playing it Saturday.",
        question: null,
        rating: 5,
        willPlay: "yes",
      },
    ]);
    expect(report?.supportLog).toEqual([
      {
        kind: "radio",
        outlet: "Late Night Sessions",
        playedOn: "2026-12-12",
        url: "https://radio.example.com/late",
        creditedName: "DJ Mara",
      },
      { kind: "dj_set", outlet: null, playedOn: "2026-12-10", url: null, creditedName: null },
      {
        kind: "chart",
        outlet: "Example Top 10",
        playedOn: "2026-12-01",
        url: null,
        creditedName: null,
      },
    ]);
    const shown = JSON.stringify(report);
    for (const hidden of [
      "@example.com",
      "Ines",
      "handle-of-ines",
      "Typed Example",
      "Mara Example",
      mara,
      ines,
    ]) {
      expect(shown).not.toContain(hidden);
    }
  });

  it("shows only the name of someone who agreed before the form asked about more", async () => {
    const workspaceId = await createWorkspace();
    const trackId = await createTrack(workspaceId, "Old Credit");
    const contactId = await newContact(workspaceId, "Noor Example");
    await deliver(workspaceId, await newCampaign(workspaceId, trackId), contactId, {
      feedback: {
        rating: 2,
        willPlay: "no",
        comment: "Not for my sets.",
        commentQuestion: "Where would you play it?",
        creditName: "Noor",
        nameOnly: true,
      },
    });
    const report = await buildTrackReport(workspaceId, trackId);
    expect(report?.supporters).toEqual([
      { name: "Noor", quote: null, question: null, rating: null, willPlay: null },
    ]);
  });

  it("shows the question a quote answered, and never the preferred version", async () => {
    const workspaceId = await createWorkspace();
    const trackId = await createTrack(workspaceId, "Asked");
    const contactId = await newContact(workspaceId, "Noor Example");
    await deliver(workspaceId, await newCampaign(workspaceId, trackId), contactId, {
      feedback: {
        comment: "Yes",
        commentQuestion: "Would you like to sign it?",
        preferredVersion: "Dub Mix",
        creditName: "Noor",
      },
    });
    const report = await buildTrackReport(workspaceId, trackId);
    expect(report?.supporters).toEqual([
      {
        name: "Noor",
        quote: "Yes",
        question: "Would you like to sign it?",
        rating: null,
        willPlay: null,
      },
    ]);
    expect(JSON.stringify(report)).not.toContain("Dub Mix");
  });

  it("drops the credit of someone who opted out since", async () => {
    const { workspaceId, userId, trackId, mara } = await seedTrack();
    await markContactOptedOut(workspaceId, mara, userId);
    const report = await buildTrackReport(workspaceId, trackId);
    expect(report?.supporters).toEqual([]);
    expect(JSON.stringify(report)).not.toContain("DJ Mara");
    expect(report?.privateFeedback).toBe(2);
  });

  it("is not built for another workspace's track", async () => {
    const { trackId } = await seedTrack();
    expect(await buildTrackReport(await createWorkspace(), trackId)).toBeNull();
  });
});

describe("report links", () => {
  async function tokenOf(url: string): Promise<string> {
    const token = url.split("/r/")[1];
    if (!token) throw new Error("no token in the report URL");
    return token;
  }

  it("opens with the token, stores only its hash, and closes when turned off", async () => {
    const { workspaceId, userId, trackId } = await seedTrack();
    const created = await createReportLink(workspaceId, trackId, userId, {
      label: "For Example Records",
      expiry: "never",
    });
    if (!created.ok) throw new Error("report link not created");
    expect(created.url).toMatch(/\/r\/[A-Za-z0-9_-]{22}$/);
    const token = await tokenOf(created.url);

    const stored = await db()
      .select()
      .from(trackReportLink)
      .where(eq(trackReportLink.workspaceId, workspaceId));
    expect(stored).toHaveLength(1);
    expect(JSON.stringify(stored)).not.toContain(token);

    expect((await openTrackReport(token))?.summary.sent).toBe(3);

    const [link] = await listReportLinks(workspaceId, trackId);
    expect(link?.label).toBe("For Example Records");
    if (!link) throw new Error("no report link listed");
    // Another workspace cannot turn it off.
    expect(await revokeReportLink(await createWorkspace(), link.id, userId)).toBe(false);
    expect(await openTrackReport(token)).not.toBeNull();
    expect(await revokeReportLink(workspaceId, link.id, userId)).toBe(true);
    expect(await openTrackReport(token)).toBeNull();
    expect(await listReportLinks(workspaceId, trackId)).toEqual([]);
  });

  it("gives the same nothing for expired, malformed, unknown and listening tokens", async () => {
    const { workspaceId, userId, trackId } = await seedTrack();
    const now = new Date("2026-12-19T12:00:00Z");
    const created = await createReportLink(workspaceId, trackId, userId, { expiry: "7" }, now);
    if (!created.ok) throw new Error("report link not created");
    const token = await tokenOf(created.url);
    expect(await openTrackReport(token, new Date("2026-12-25T12:00:00Z"))).not.toBeNull();
    expect(await openTrackReport(token, new Date("2026-12-26T12:00:01Z"))).toBeNull();

    expect(await openTrackReport("not a token")).toBeNull();
    expect(await openTrackReport(generateListenToken().token)).toBeNull();

    // A listening token of this very track does not open its report.
    const [linkRow] = await db()
      .select({ id: listenLink.id })
      .from(listenLink)
      .where(eq(listenLink.workspaceId, workspaceId))
      .limit(1);
    if (!linkRow) throw new Error("no listening link");
    const listening = generateListenToken();
    await db().insert(listenLinkToken).values({
      workspaceId,
      listenLinkId: linkRow.id,
      tokenHash: listening.hash,
      issuedAt: now,
    });
    expect(await openTrackReport(listening.token)).toBeNull();
  });

  it("refuses a link for another workspace's track", async () => {
    const { trackId, userId } = await seedTrack();
    expect(
      await createReportLink(await createWorkspace(), trackId, userId, { expiry: "never" }),
    ).toEqual({ ok: false });
  });
});

describe("support log", () => {
  it("adds, edits and deletes entries within the workspace only", async () => {
    const { workspaceId, trackId, mara } = await seedTrack();
    const otherWorkspace = await createWorkspace();
    const stranger = await newContact(otherWorkspace, "Stranger Example");

    expect(
      await createSupportEntry(workspaceId, trackId, {
        contactId: stranger,
        kind: "radio",
        playedOn: "2026-12-01",
      }),
    ).toEqual({ ok: false, error: "contact" });
    expect(
      await createSupportEntry(otherWorkspace, trackId, {
        supporterName: "Someone",
        kind: "radio",
        playedOn: "2026-12-01",
      }),
    ).toEqual({ ok: false, error: "not_found" });

    await createSupportEntry(workspaceId, trackId, {
      contactId: mara,
      kind: "radio",
      playedOn: "2026-12-01",
    });
    const [entry] = await listSupportEntries(workspaceId, trackId);
    if (!entry) throw new Error("entry not listed");
    expect(entry).toMatchObject({ who: "Mara Example", kind: "radio", playedOn: "2026-12-01" });

    expect(
      await updateSupportEntry(otherWorkspace, trackId, entry.id, {
        supporterName: "Hijack",
        kind: "other",
        playedOn: "2026-12-02",
      }),
    ).toEqual({ ok: false, error: "not_found" });
    expect(
      await updateSupportEntry(workspaceId, trackId, entry.id, {
        supporterName: "Mara on Example FM",
        kind: "playlist",
        outlet: "Weekend Picks",
        playedOn: "2026-12-03",
      }),
    ).toEqual({ ok: true });
    expect((await listSupportEntries(workspaceId, trackId))[0]).toMatchObject({
      contactId: null,
      who: "Mara on Example FM",
      kind: "playlist",
      outlet: "Weekend Picks",
    });

    expect(await deleteSupportEntry(otherWorkspace, entry.id)).toBe(false);
    expect(await deleteSupportEntry(workspaceId, entry.id)).toBe(true);
    expect(await listSupportEntries(workspaceId, trackId)).toEqual([]);
  });

  it("suggests people who said they'll play it until a play is logged for them", async () => {
    const { workspaceId, trackId, mara, ines } = await seedTrack();
    const names = async () =>
      (await listWillPlaySuggestions(workspaceId, trackId)).map((row) => row.name).sort();
    expect(await names()).toEqual(["Ines Example", "Mara Example"]);
    await createSupportEntry(workspaceId, trackId, {
      contactId: mara,
      kind: "dj_set",
      playedOn: "2026-12-05",
    });
    expect(await names()).toEqual(["Ines Example"]);
    expect(
      (await listWillPlaySuggestions(workspaceId, trackId)).find((row) => row.contactId === ines)
        ?.answeredAt,
    ).toBeInstanceOf(Date);
    expect(await listWillPlaySuggestions(await createWorkspace(), trackId)).toEqual([]);
  });

  it("goes with an erased contact, and moves to the kept one in a merge", async () => {
    const { workspaceId, userId, trackId, mara, ines, juno } = await seedTrack();
    for (const contactId of [mara, ines]) {
      await createSupportEntry(workspaceId, trackId, {
        contactId,
        kind: "radio",
        playedOn: "2026-12-05",
      });
    }
    await eraseContact(workspaceId, mara, userId);
    expect((await listSupportEntries(workspaceId, trackId)).map((row) => row.contactId)).toEqual([
      ines,
    ]);

    const merged = await mergeContacts(workspaceId, juno, ines, userId);
    expect(merged.ok).toBe(true);
    const rows = await db()
      .select({ contactId: supportEntry.contactId })
      .from(supportEntry)
      .where(and(eq(supportEntry.workspaceId, workspaceId), eq(supportEntry.trackId, trackId)));
    expect(rows).toEqual([{ contactId: juno }]);
  });
});
