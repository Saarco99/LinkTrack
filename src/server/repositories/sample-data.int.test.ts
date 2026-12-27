import { randomUUID } from "node:crypto";
import { and, eq, getTableName, isTable, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  createChannelAccount,
  createContact,
  createFullTree,
  createTrack,
  createWorkspace,
} from "@tests/integration/fixtures";
import { encrypt } from "@/server/crypto/encryption";
import { db } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import {
  campaign,
  campaignRecipient,
  contact,
  listenLinkToken,
  message,
  suppression,
  track,
  user,
} from "@/server/db/schema";
import { runCampaignAgain, previewCampaignRerun } from "@/server/services/campaign-rerun";
import { mergeContacts } from "@/server/services/contact-merge";
import { loadListeningHeatMap } from "@/server/services/heat-map";
import { sendMessageToSelf } from "@/server/services/message-self-test";
import { sendNextEmail, type SendingDeps } from "@/server/services/sending";
import {
  checkRecipientContactable,
  contactOptedOutAt,
  findNotContactable,
  markContactOptedOut,
} from "@/server/services/suppression";
import { uploadTrackAudio } from "@/server/services/track-audio";
import { createReportLink } from "@/server/services/track-report";
import { adminOverview } from "./admin-stats";
import { getCampaignReport } from "./campaign-report";
import {
  addRecipientChannels,
  approveMessages,
  createCampaign,
  listRecipientCandidates,
  listTrackChoices,
  setDeliverInMorning,
} from "./campaigns";
import { contactsWithoutPicture } from "./contact-pictures";
import { getContactTimeline } from "./contact-timeline";
import { getContact, updateContact } from "./contacts";
import { getDailyDigestActivity } from "./daily-digest";
import { listWorkspacesWithDueFollowUps } from "./follow-ups";
import { countActivity, getHomeSummary, listLatestActivity } from "./home";
import {
  addSampleData,
  getSampleDataStatus,
  isSampleCampaign,
  isSampleMessage,
  removeSampleData,
  type SampleTexts,
} from "./sample-data";
import { getSentTileCounts, listSentMessages } from "./sent";
import { workspaceUploadBytes } from "./storage-usage";
import { createSupportEntry, listContactChoices, listSupportEntries } from "./support-log";
import { insertTrackAsset } from "./track-assets";
import { updateTrack } from "./tracks";

const DAY = 86_400_000;

const texts: SampleTexts = {
  trackTitle: "Night Signal",
  trackVersion: "Original Mix",
  genre: "Melodic techno",
  trackNotes: "Made up.",
  campaignName: "Night Signal: first listeners",
  subjectTemplate: "New track: {{track}}",
  bodyTemplate: "Hi {{first_name}}, {{listen_link}}",
  subject: "New track: Night Signal",
  bodyFor: (firstName) => `Hi ${firstName}, {{listen_link}}`,
  comments: { mara: "Perfect break.", theo: "Shorter intro?" },
  replySnippet: "Can I get a WAV?",
};

async function createArtist(): Promise<string> {
  const [row] = await db()
    .insert(user)
    .values({ name: "Nova Lights", email: `artist-${randomUUID()}@example.com` })
    .returning({ id: user.id });
  if (!row) throw new Error("user insert returned no row");
  return row.id;
}

async function sampleWorkspace() {
  const workspaceId = await createWorkspace();
  const userId = await createArtist();
  const added = await addSampleData(workspaceId, { userId, texts });
  if (!added.ok) throw new Error(added.error);
  const [trackRow] = await db()
    .select({ id: track.id })
    .from(track)
    .where(eq(track.workspaceId, workspaceId));
  const contacts = await db()
    .select({ id: contact.id, name: contact.name })
    .from(contact)
    .where(eq(contact.workspaceId, workspaceId));
  if (!trackRow) throw new Error("no sample track");
  const contactId = (name: string) => {
    const found = contacts.find((row) => row.name === name);
    if (!found) throw new Error(`no sample contact ${name}`);
    return found.id;
  };
  return { workspaceId, userId, campaignId: added.campaignId, trackId: trackRow.id, contactId };
}

/** Row counts of every table that holds workspace data. */
async function rowCounts(workspaceId: string): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of Object.values(schema)) {
    if (!isTable(table) || !("workspaceId" in table)) continue;
    const result = await db().execute<{ n: number }>(
      sql`select count(*)::int as n from ${table} where workspace_id = ${workspaceId}`,
    );
    counts[getTableName(table)] = result.rows[0]?.n ?? 0;
  }
  return counts;
}

describe("adding sample data", () => {
  it("fills Home, the Sent page, the report and a contact's timeline", async () => {
    const { workspaceId, campaignId, trackId, contactId } = await sampleWorkspace();

    expect(await getHomeSummary(workspaceId)).toMatchObject({
      isSample: true,
      tracks: 1,
      contacts: 8,
      // The getting-started guide still asks for the artist's own work.
      realTracks: 0,
      realContacts: 0,
      hasWrittenMessage: false,
      hasSentMessage: false,
      latestCampaignId: null,
    });
    const allTime = { from: null, before: null };
    expect(await countActivity(workspaceId, "played", allTime, true)).toBe(5);
    expect(await countActivity(workspaceId, "played", allTime, false)).toBe(0);
    const activity = await listLatestActivity(workspaceId);
    expect(activity).toHaveLength(5);
    expect(activity.every((item) => item.isSample)).toBe(true);

    const sent = await listSentMessages(workspaceId, { page: 1 });
    expect(sent.total).toBe(8);
    expect(sent.rows.every((row) => row.isSample && row.state === "sent")).toBe(true);

    expect(await getSentTileCounts(workspaceId, {})).toMatchObject({
      isSample: true,
      sentMessages: 8,
      opened: 7,
      wentToSoundCloud: 1,
      played: 5,
      completed: 2,
      feedback: 3,
      replied: 1,
    });

    const report = await getCampaignReport(workspaceId, campaignId);
    expect(report?.messages.filter((row) => row.opened)).toHaveLength(7);
    expect(report?.messages.filter((row) => row.plays > 0)).toHaveLength(5);
    expect(report?.messages.filter((row) => row.completed)).toHaveLength(2);
    expect(report?.messages.filter((row) => row.replied)).toHaveLength(1);

    const heat = await loadListeningHeatMap(workspaceId, trackId, campaignId);
    expect(heat?.map).toMatchObject({ kind: "ready", listeners: 5 });

    const kinds = (await getContactTimeline(workspaceId, contactId("Mara Quell"))).map(
      (entry) => entry.kind,
    );
    expect(kinds).toEqual(
      expect.arrayContaining(["message_state", "opened", "played", "feedback", "replied"]),
    );
    const optedOut = await findNotContactable(workspaceId, [contactId("Juno Achterberg")]);
    expect([...optedOut.values()]).toEqual(["opted_out"]);
    // Shown as their own choice, though sample data writes no audit entry.
    expect(await contactOptedOutAt(workspaceId, contactId("Juno Achterberg"))).not.toBeNull();
  });

  it("is refused a second time, and once there is a track or a campaign", async () => {
    const { workspaceId, userId } = await sampleWorkspace();
    expect(await getSampleDataStatus(workspaceId)).toEqual({ present: true, canAdd: false });
    expect(await addSampleData(workspaceId, { userId, texts })).toEqual({
      ok: false,
      error: "already_added",
    });

    const started = await createWorkspace();
    expect(await getSampleDataStatus(started)).toEqual({ present: false, canAdd: true });
    await createTrack(started);
    expect(await getSampleDataStatus(started)).toEqual({ present: false, canAdd: false });
    expect(await addSampleData(started, { userId, texts })).toEqual({
      ok: false,
      error: "not_empty",
    });
  });

  it("adds one set when the button is pressed twice at once", async () => {
    const workspaceId = await createWorkspace();
    const userId = await createArtist();
    const results = await Promise.all([
      addSampleData(workspaceId, { userId, texts }),
      addSampleData(workspaceId, { userId, texts }),
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect((await rowCounts(workspaceId)).contact).toBe(8);
  });
});

describe("removing sample data", () => {
  it("removes all of it and nothing else, in this workspace only", async () => {
    const { workspaceId } = await sampleWorkspace();
    const other = await sampleWorkspace();
    const otherBefore = await rowCounts(other.workspaceId);
    // Real work added alongside, with a row in every table.
    await createFullTree(workspaceId);
    const realOnly = await createWorkspace();
    await createFullTree(realOnly);

    expect(await removeSampleData(workspaceId)).toEqual({ ok: true, removed: true });

    expect(await rowCounts(workspaceId)).toEqual(await rowCounts(realOnly));
    expect(await rowCounts(other.workspaceId)).toEqual(otherBefore);
    expect(await getSampleDataStatus(workspaceId)).toEqual({ present: false, canAdd: false });
    expect(await removeSampleData(workspaceId)).toEqual({ ok: true, removed: false });
  });

  it("removes nothing when real data points at a sample row", async () => {
    const { workspaceId, trackId } = await sampleWorkspace();
    // The app refuses this; the database is the last line of defence.
    await db()
      .insert(campaign)
      .values({ workspaceId, trackId, name: "Real campaign", linkExpiryDays: 30 });
    const before = await rowCounts(workspaceId);
    expect(await removeSampleData(workspaceId)).toEqual({ ok: false, error: "in_use" });
    expect(await rowCounts(workspaceId)).toEqual(before);
  });

  it("keeps a real opt-out of the same address", async () => {
    const { workspaceId, userId, contactId } = await sampleWorkspace();
    const juno = await getContact(workspaceId, contactId("Juno Achterberg"));
    if (!juno?.email) throw new Error("no sample email");
    // The address is unique per workspace, so the sample contact goes first.
    await db()
      .update(contact)
      .set({ email: null, emailNormalized: null })
      .where(eq(contact.id, juno.id));
    const real = await createContact(workspaceId, juno.email);
    await markContactOptedOut(workspaceId, real, userId);

    await removeSampleData(workspaceId);
    expect((await findNotContactable(workspaceId, [real])).get(real)).toBe("opted_out");
  });

  it("takes an opt-out recorded on a sample contact with it", async () => {
    const { workspaceId, userId, contactId } = await sampleWorkspace();
    await markContactOptedOut(workspaceId, contactId("Mara Quell"), userId);
    await removeSampleData(workspaceId);
    expect((await rowCounts(workspaceId)).suppression).toBe(0);
  });
});

describe("sample data can never send anything", () => {
  it("issues no listening token, so no sample link opens", async () => {
    const { workspaceId } = await sampleWorkspace();
    expect(await db().$count(listenLinkToken, eq(listenLinkToken.workspaceId, workspaceId))).toBe(
      0,
    );
  });

  it("blocks every sample contact and recipient on every channel", async () => {
    const { workspaceId } = await sampleWorkspace();
    const recipients = await db()
      .select({ id: campaignRecipient.id, contactId: campaignRecipient.contactId })
      .from(campaignRecipient)
      .where(eq(campaignRecipient.workspaceId, workspaceId));
    const blocked = await findNotContactable(
      workspaceId,
      recipients.flatMap((row) => row.contactId ?? []),
    );
    expect(blocked.size).toBe(8);
    for (const recipient of recipients) {
      expect(await checkRecipientContactable(workspaceId, recipient.id)).toMatchObject({
        contactable: false,
      });
    }
  });

  it("cannot approve a sample message again, test-send it or schedule it", async () => {
    const { workspaceId, userId, campaignId } = await sampleWorkspace();
    const [first] = await db()
      .update(message)
      .set({ state: "draft", sentAt: null })
      .where(eq(message.workspaceId, workspaceId))
      .returning({ id: message.id });
    if (!first) throw new Error("no sample message");
    expect(await approveMessages(workspaceId, campaignId, null, userId)).toEqual({ approved: 0 });
    expect(await approveMessages(workspaceId, campaignId, [first.id], userId)).toEqual({
      approved: 0,
    });
    expect(await setDeliverInMorning(workspaceId, campaignId, true)).toBe(false);
    expect(
      await sendMessageToSelf(
        workspaceId,
        { userId, email: "artist@example.com", name: "Nova Lights" },
        first.id,
      ),
    ).toEqual({ ok: false, error: "not_found" });
  });

  it("never hands a sample email to the mail server, even when one is forced into the queue", async () => {
    const { workspaceId, userId, campaignId } = await sampleWorkspace();
    const accountId = await createChannelAccount(
      workspaceId,
      encrypt("credentials", JSON.stringify({ smtpPassword: "fixture-password" })),
    );
    // A real person dragged into the sample campaign, and a sample person
    // dragged into a real one: neither the app nor the button can do this.
    const realContact = await createContact(workspaceId);
    const [joined] = await db()
      .insert(campaignRecipient)
      .values({ workspaceId, campaignId, contactId: realContact, channel: "email" })
      .returning({ id: campaignRecipient.id });
    const realTrack = await createTrack(workspaceId, "Harbour Lights");
    const real = await createCampaign(
      workspaceId,
      {
        name: "Real campaign",
        trackId: realTrack,
        channelAccountId: accountId,
        linkExpiryDays: 30,
        allowDownload: false,
      },
      userId,
    );
    if (!joined || !real.ok) throw new Error("setup failed");
    const [mara] = await db()
      .select({ id: contact.id })
      .from(contact)
      .where(and(eq(contact.workspaceId, workspaceId), eq(contact.name, "Mara Quell")));
    const [dragged] = await db()
      .insert(campaignRecipient)
      .values({
        workspaceId,
        campaignId: real.id,
        contactId: mara?.id ?? null,
        channel: "email",
      })
      .returning({ id: campaignRecipient.id });
    if (!dragged) throw new Error("setup failed");
    await db()
      .insert(message)
      .values(
        [joined.id, dragged.id].map((campaignRecipientId) => ({
          workspaceId,
          campaignRecipientId,
        })),
      );
    const queued = await db()
      .update(message)
      .set({
        state: "queued",
        sentAt: null,
        channelAccountId: accountId,
        queuedAt: new Date(),
        toAddress: "someone@example.com",
        subject: "Forced",
        body: "Hi {{listen_link}}",
      })
      .where(eq(message.workspaceId, workspaceId))
      .returning({ id: message.id });
    expect(queued).toHaveLength(10);

    let delivered = 0;
    const deps: SendingDeps = {
      now: () => new Date(),
      random: () => 0,
      appUrl: "https://linktrack.example.com",
      adapterFor: () => ({
        channel: "email",
        mode: "automatic",
        send: async (outgoing) => {
          delivered += 1;
          return { kind: "sent", providerMessageId: `<${outgoing.messageId}@example.com>` };
        },
      }),
    };
    let result = await sendNextEmail(workspaceId, accountId, deps);
    for (let turn = 0; result.kind === "continue" && turn < 20; turn += 1) {
      result = await sendNextEmail(workspaceId, accountId, deps);
    }
    expect(result.kind).toBe("idle");
    expect(delivered).toBe(0);
    expect(
      await db().$count(
        message,
        and(eq(message.workspaceId, workspaceId), eq(message.state, "sent")),
      ),
    ).toBe(0);
    expect(await db().$count(listenLinkToken, eq(listenLinkToken.workspaceId, workspaceId))).toBe(
      0,
    );
  });

  it("keeps sample people and the sample track out of real campaigns", async () => {
    const { workspaceId, userId, trackId, contactId } = await sampleWorkspace();
    const accountId = await createChannelAccount(workspaceId, "unused-in-these-tests");
    const settings = {
      name: "Real campaign",
      channelAccountId: accountId,
      linkExpiryDays: 30,
      allowDownload: false,
    };
    expect(await listTrackChoices(workspaceId)).toEqual([]);
    expect(await createCampaign(workspaceId, { ...settings, trackId }, userId)).toEqual({
      ok: false,
      field: "trackId",
    });

    const realTrack = await createTrack(workspaceId, "Harbour Lights");
    const real = await createCampaign(workspaceId, { ...settings, trackId: realTrack }, userId);
    if (!real.ok) throw new Error("real campaign refused");
    const realContact = await createContact(workspaceId);
    const candidates = await listRecipientCandidates(workspaceId, real.id, {});
    expect(JSON.stringify(candidates)).toContain(realContact);
    expect(JSON.stringify(candidates)).not.toContain(contactId("Mara Quell"));
    expect(
      await addRecipientChannels(
        workspaceId,
        real.id,
        [
          { contactId: contactId("Mara Quell"), channel: "email" },
          { contactId: realContact, channel: "email" },
        ],
        userId,
      ),
    ).toEqual({ added: 1, skipped: 1 });
  });

  it("keeps the sample campaign finished: nobody joins it and it never runs again", async () => {
    const { workspaceId, userId, campaignId } = await sampleWorkspace();
    const realContact = await createContact(workspaceId);
    expect(
      await addRecipientChannels(
        workspaceId,
        campaignId,
        [{ contactId: realContact, channel: "email" }],
        userId,
      ),
    ).toEqual({ added: 0, skipped: 1 });
    expect(await previewCampaignRerun(workspaceId, campaignId)).toBeNull();
    expect(
      await runCampaignAgain(workspaceId, campaignId, {
        actorUserId: userId,
        formatName: (name) => `${name} again`,
        // A real track would not make the made-up people sendable.
        trackId: await createTrack(workspaceId, "Harbour Lights"),
        recipients: "same",
      }),
    ).toEqual({ ok: false, error: "not_found" });
    // "Not opened yet" for over a week would earn a real recipient a draft.
    const due = await listWorkspacesWithDueFollowUps(new Date(Date.now() + 10 * DAY));
    expect(due).not.toContain(workspaceId);
  });

  it("knows its own campaign and messages, in its own workspace only", async () => {
    const { workspaceId, campaignId } = await sampleWorkspace();
    const other = await createWorkspace();
    const [row] = await db()
      .select({ id: message.id })
      .from(message)
      .where(eq(message.workspaceId, workspaceId))
      .limit(1);
    if (!row) throw new Error("no sample message");
    expect(await isSampleCampaign(workspaceId, campaignId)).toBe(true);
    expect(await isSampleCampaign(other, campaignId)).toBe(false);
    expect(await isSampleMessage(workspaceId, row.id)).toBe(true);
    expect(await isSampleMessage(other, row.id)).toBe(false);
  });
});

describe("sample rows stay out of the support log, reports and copies", () => {
  it("logs no play on the sample track and shares no report of it", async () => {
    const { workspaceId, userId, trackId } = await sampleWorkspace();
    const entry = { supporterName: "Someone", kind: "radio", playedOn: "2026-12-01" } as const;
    expect(await createSupportEntry(workspaceId, trackId, entry)).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await createReportLink(workspaceId, trackId, userId, { expiry: "never" })).toEqual({
      ok: false,
    });
  });

  it("offers no sample person for a real play, which would go with the sample data", async () => {
    const { workspaceId, contactId } = await sampleWorkspace();
    const realTrack = await createTrack(workspaceId, "Harbour Lights");
    const realContact = await createContact(workspaceId);
    expect((await listContactChoices(workspaceId)).map(({ id }) => id)).toEqual([realContact]);
    const play = { kind: "radio", playedOn: "2026-12-01" } as const;
    expect(
      await createSupportEntry(workspaceId, realTrack, {
        ...play,
        contactId: contactId("Mara Quell"),
      }),
    ).toEqual({ ok: false, error: "contact" });

    await createSupportEntry(workspaceId, realTrack, { ...play, contactId: realContact });
    expect(await removeSampleData(workspaceId)).toEqual({ ok: true, removed: true });
    expect(await listSupportEntries(workspaceId, realTrack)).toHaveLength(1);
  });

  it("never copies a real campaign onto the sample track", async () => {
    const { workspaceId, userId, trackId } = await sampleWorkspace();
    const realTrack = await createTrack(workspaceId, "Harbour Lights");
    const real = await createCampaign(
      workspaceId,
      {
        name: "Real promo",
        trackId: realTrack,
        channelAccountId: await createChannelAccount(workspaceId, "unused-in-these-tests"),
        linkExpiryDays: 30,
        allowDownload: false,
      },
      userId,
    );
    if (!real.ok) throw new Error("real campaign refused");
    expect(
      await runCampaignAgain(workspaceId, real.id, {
        actorUserId: userId,
        formatName: (name) => `${name} (copy)`,
        trackId,
        recipients: "new",
      }),
    ).toEqual({ ok: false, error: "track_unavailable" });
  });
});

describe("sample rows are read-only", () => {
  it("refuses edits, links, uploads and merges, so nothing real hides in them", async () => {
    const { workspaceId, userId, trackId, contactId } = await sampleWorkspace();
    const mara = contactId("Mara Quell");
    const details = await getContact(workspaceId, mara);
    if (!details) throw new Error("no sample contact");
    expect(
      await updateContact(
        workspaceId,
        mara,
        {
          ...details,
          emailNormalized: details.email,
          soundcloudUrlNormalized: null,
        },
        userId,
      ),
    ).toEqual({ ok: false, error: "not_found" });
    expect(
      await updateTrack(workspaceId, trackId, { title: "My real track", status: "unreleased" }),
    ).toBe(false);
    expect(
      await insertTrackAsset(workspaceId, trackId, {
        kind: "dropbox",
        purpose: "stream",
        url: "https://www.dropbox.com/scl/fi/example/track.wav",
        display: "dropbox.com/…/track.wav",
      }),
    ).toBeNull();
    expect(
      await uploadTrackAudio(workspaceId, trackId, {
        fileName: "track.wav",
        body: new Blob([new Uint8Array(64)]).stream(),
      }),
    ).toEqual({ ok: false, error: "not_found" });
    const real = await createContact(workspaceId);
    expect(await mergeContacts(workspaceId, real, mara, userId)).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  it("never looks a sample profile up on SoundCloud", async () => {
    const { workspaceId } = await sampleWorkspace();
    await db()
      .update(contact)
      .set({ soundcloudAvatarCheckedAt: null })
      .where(and(eq(contact.workspaceId, workspaceId), eq(contact.isSample, true)));
    const targets = await contactsWithoutPicture(1_000);
    expect(targets.map((target) => target.workspaceId)).not.toContain(workspaceId);
  });
});

describe("sample activity stays out of the numbers", () => {
  it("never adds up with the artist's own numbers on Home, Sent and the heat map", async () => {
    const { workspaceId, campaignId: sampleCampaignId } = await sampleWorkspace();
    const real = await createFullTree(workspaceId);
    // The same real work in a workspace that never saw sample data.
    const plain = await createWorkspace();
    const plainReal = await createFullTree(plain);

    const squares = await getHomeSummary(workspaceId);
    expect(squares).toEqual({
      ...(await getHomeSummary(plain)),
      latestCampaignId: squares.latestCampaignId,
    });
    expect(squares.isSample).toBe(false);

    const now = new Date();
    const own = await getSentTileCounts(workspaceId, {}, now);
    expect(own).toEqual(await getSentTileCounts(plain, {}, now));
    expect(own.isSample).toBe(false);
    // A filter that finds nothing of the artist's own says 0, not a sample number.
    for (const result of ["not_opened", "played", "replied"] as const) {
      expect(await getSentTileCounts(workspaceId, { result }, now)).toEqual(
        await getSentTileCounts(plain, { result }, now),
      );
    }
    // Chosen on purpose, the sample campaign still shows its own, labelled.
    expect(
      await getSentTileCounts(workspaceId, { campaignId: sampleCampaignId }, now),
    ).toMatchObject({ isSample: true, sentMessages: 8, played: 5 });

    expect((await loadListeningHeatMap(workspaceId, real.trackId))?.map).toEqual(
      (await loadListeningHeatMap(plain, plainReal.trackId))?.map,
    );
  });

  it("does not count in admin stats, the daily digest or storage", async () => {
    const now = new Date();
    // The artist is a real sign-up; only what the button adds must not count.
    const workspaceId = await createWorkspace();
    const userId = await createArtist();
    const before = await adminOverview(now);
    expect(await addSampleData(workspaceId, { userId, texts })).toMatchObject({ ok: true });

    expect(await adminOverview(now)).toEqual(before);
    expect(
      await getDailyDigestActivity(workspaceId, new Date(now.getTime() - 60 * DAY), now),
    ).toEqual({ opens: 0, soundcloud: 0, plays: 0, feedback: 0, replies: 0 });
    expect(await workspaceUploadBytes(workspaceId)).toBe(0);
    expect(
      await db().$count(
        suppression,
        and(eq(suppression.workspaceId, workspaceId), eq(suppression.isSample, false)),
      ),
    ).toBe(0);
  });
});
