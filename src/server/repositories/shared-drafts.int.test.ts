import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  createChannelAccount,
  createPlayableTrack,
  createWorkspace,
} from "@tests/integration/fixtures";
import { encrypt } from "@/server/crypto/encryption";
import { db } from "@/server/db/client";
import { artistProfile, contact, message, release, track, user } from "@/server/db/schema";
import { runCampaignAgain } from "@/server/services/campaign-rerun";
import {
  addRecipients,
  approveMessages,
  cancelMessage,
  createCampaign,
  getPreviewRows,
  listCampaignRecipients,
  reopenMessage,
  resetMessageText,
  rewriteSharedDrafts,
  saveCampaignTemplate,
  saveMessageText,
  type ChangedWords,
} from "./campaigns";
import { createRelease } from "./releases";

// Fictional people and example.com addresses only (CLAUDE.md §9).

const SHARED = { subject: "{{track}}", body: "Hi {{first_name}}, {{track}}\n{{listen_link}}" };

/** A campaign with Ana, Ben and Cleo, each with a draft from the shared message. */
async function setup(subject: "track" | "release" = "track") {
  const workspaceId = await createWorkspace();
  const [owner] = await db()
    .insert(user)
    .values({ name: "Nova Lights", email: `owner-${randomUUID()}@example.com` })
    .returning({ id: user.id });
  if (!owner) throw new Error("no user");
  const trackId = await createPlayableTrack(workspaceId);
  await db().update(track).set({ title: "Nigth Drive" }).where(eq(track.id, trackId));
  let releaseId: string | undefined;
  if (subject === "release") {
    const second = await createPlayableTrack(workspaceId);
    const made = await createRelease(workspaceId, {
      title: "Harbor EP",
      trackIds: [trackId, second],
    });
    if (!made.ok) throw new Error(made.error);
    releaseId = made.id;
  }
  const accountId = await createChannelAccount(
    workspaceId,
    encrypt("credentials", JSON.stringify({ smtpPassword: "fixture-password" })),
  );
  const newCampaign = async (name: string) => {
    const created = await createCampaign(
      workspaceId,
      {
        name,
        ...(releaseId === undefined ? { trackId } : { releaseId }),
        channelAccountId: accountId,
        linkExpiryDays: 30,
        allowDownload: false,
      },
      owner.id,
    );
    if (!created.ok) throw new Error(created.field);
    return created.id;
  };
  const campaignId = await newCampaign("Night Drive promo");
  const people = await db()
    .insert(contact)
    .values(
      ["Ana", "Ben", "Cleo"].map((first) => {
        const email = `${first.toLowerCase()}-${randomUUID()}@example.com`;
        return { workspaceId, name: `${first} Example`, email, emailNormalized: email };
      }),
    )
    .returning({ id: contact.id });
  const contactIds = people.map((row) => row.id);
  await addRecipients(workspaceId, campaignId, contactIds, owner.id);
  await saveCampaignTemplate(workspaceId, campaignId, SHARED);

  const drafts = async (id = campaignId) =>
    new Map(
      (await listCampaignRecipients(workspaceId, id)).map((row) => [
        (row.name ?? "").split(" ")[0] ?? "",
        row,
      ]),
    );
  const idOf = async (first: string) => (await drafts()).get(first)?.messageId ?? "";
  const bodies = async (id = campaignId) =>
    Object.fromEntries([...(await drafts(id))].map(([first, row]) => [first, row.body]));
  const retitle = async (title: string) => {
    if (releaseId === undefined) {
      await db().update(track).set({ title }).where(eq(track.id, trackId));
    } else {
      await db().update(release).set({ title }).where(eq(release.id, releaseId));
    }
    await rewriteSharedDrafts(workspaceId, releaseId === undefined ? { trackId } : { releaseId });
  };
  return {
    workspaceId,
    userId: owner.id,
    trackId,
    campaignId,
    contactIds,
    newCampaign,
    drafts,
    idOf,
    bodies,
    retitle,
  };
}

const says = (first: string, title: string) => `Hi ${first}, ${title}\n{{listen_link}}`;

describe("drafts that follow the shared message", () => {
  it("name the new title of the track, and leave personal texts alone", async () => {
    const { workspaceId, idOf, bodies, drafts, retitle } = await setup();
    const own = { subject: "For Ben", body: "Ben, this Nigth Drive is yours\n{{listen_link}}" };
    expect(await saveMessageText(workspaceId, await idOf("Ben"), own)).toMatchObject({ ok: true });

    await retitle("Night Drive");
    expect(await bodies()).toEqual({
      Ana: says("Ana", "Night Drive"),
      Ben: own.body,
      Cleo: says("Cleo", "Night Drive"),
    });
    expect((await drafts()).get("Ana")?.subject).toBe("Night Drive");
  });

  it("name the new title of a release", async () => {
    const { bodies, retitle } = await setup("release");
    expect(await bodies()).toMatchObject({ Ana: says("Ana", "Harbor EP") });
    await retitle("Harbour EP");
    expect(await bodies()).toMatchObject({ Ana: says("Ana", "Harbour EP") });
  });

  it("use a contact's corrected name and the artist's new name", async () => {
    const { workspaceId, campaignId, contactIds, bodies } = await setup();
    await db()
      .update(contact)
      .set({ name: "Anna Example" })
      .where(eq(contact.id, contactIds[0] ?? ""));
    await rewriteSharedDrafts(workspaceId, { contactId: contactIds[0] ?? "" });
    expect(await bodies()).toMatchObject({
      Anna: says("Anna", "Nigth Drive"),
      Ben: says("Ben", "Nigth Drive"),
    });

    await saveCampaignTemplate(workspaceId, campaignId, {
      subject: "{{track}}",
      body: "{{listen_link}}\n{{artist}}",
    });
    await db()
      .insert(artistProfile)
      .values({ workspaceId, displayName: "Nova", links: {} })
      .onConflictDoUpdate({ target: artistProfile.workspaceId, set: { displayName: "Nova" } });
    await rewriteSharedDrafts(workspaceId, "profile");
    expect(await bodies()).toMatchObject({ Ben: "{{listen_link}}\nNova" });
  });

  it("still count as following after the title changed", async () => {
    const { workspaceId, campaignId, idOf, retitle } = await setup();
    await saveMessageText(workspaceId, await idOf("Ben"), {
      subject: "For Ben",
      body: "Ben\n{{listen_link}}",
    });
    await retitle("Night Drive");

    const preview = await getPreviewRows(workspaceId, campaignId);
    expect(preview?.recipients.map((row) => [row.name, row.kept?.reason ?? null])).toEqual([
      ["Ana Example", null],
      ["Ben Example", "personal"],
      ["Cleo Example", null],
    ]);
    expect(
      await saveCampaignTemplate(workspaceId, campaignId, {
        subject: "New",
        body: "{{listen_link}}",
      }),
    ).toEqual({ ok: true, rendered: 2, personal: 1, unrendered: 0, missing: [] });
  });

  it("follow it again after “Use the shared message”", async () => {
    const { workspaceId, idOf, bodies, retitle } = await setup();
    const ben = await idOf("Ben");
    await saveMessageText(workspaceId, ben, { subject: "For Ben", body: "Ben\n{{listen_link}}" });
    expect(await resetMessageText(workspaceId, ben)).toBe(true);
    await retitle("Night Drive");
    expect(await bodies()).toMatchObject({ Ben: says("Ben", "Night Drive") });
  });

  it("do not count as personal when the artist saves the same words", async () => {
    const { workspaceId, idOf, bodies, retitle } = await setup();
    await saveMessageText(workspaceId, await idOf("Ben"), {
      subject: "Nigth Drive",
      body: says("Ben", "Nigth Drive"),
    });
    await retitle("Night Drive");
    expect(await bodies()).toMatchObject({ Ben: says("Ben", "Night Drive") });
  });

  it("never change what the artist approved, until it is a draft again", async () => {
    const { workspaceId, campaignId, userId, idOf, bodies, retitle } = await setup();
    const ana = await idOf("Ana");
    expect(await approveMessages(workspaceId, campaignId, [ana], userId)).toEqual({ approved: 1 });
    await retitle("Night Drive");
    expect(await bodies()).toEqual({
      Ana: says("Ana", "Nigth Drive"),
      Ben: says("Ben", "Night Drive"),
      Cleo: says("Cleo", "Night Drive"),
    });

    await cancelMessage(workspaceId, ana, userId);
    expect(await reopenMessage(workspaceId, ana, userId)).toBe(true);
    await rewriteSharedDrafts(workspaceId, { messageId: ana });
    expect(await bodies()).toMatchObject({ Ana: says("Ana", "Night Drive") });
  });

  it("get no text when a detail the message needs is taken away, and one when it is back", async () => {
    const { workspaceId, trackId, campaignId, bodies } = await setup();
    const setBpm = async (bpm: number | null) => {
      await db().update(track).set({ bpm }).where(eq(track.id, trackId));
      await rewriteSharedDrafts(workspaceId, { trackId });
    };
    await setBpm(124);
    await saveCampaignTemplate(workspaceId, campaignId, {
      subject: "{{track}}",
      body: "{{bpm}}\n{{listen_link}}",
    });
    expect(await bodies()).toMatchObject({ Ana: "124\n{{listen_link}}" });
    await setBpm(null);
    expect(await bodies()).toMatchObject({ Ana: null });
    await setBpm(126);
    expect(await bodies()).toMatchObject({ Ana: "126\n{{listen_link}}" });
  });

  it("follow in a copy of the campaign too, and a personal text stays one", async () => {
    const { workspaceId, campaignId, userId, trackId, idOf, bodies, retitle } = await setup();
    const own = { subject: "For Ben", body: "Ben\n{{listen_link}}" };
    await saveMessageText(workspaceId, await idOf("Ben"), own);
    const copy = await runCampaignAgain(workspaceId, campaignId, {
      trackId,
      recipients: "same",
      actorUserId: userId,
      formatName: (name) => `${name} (copy)`,
    });
    if (!copy.ok) throw new Error(copy.error);
    await retitle("Night Drive");
    expect(await bodies(copy.id)).toEqual({
      Ana: says("Ana", "Night Drive"),
      Ben: own.body,
      Cleo: says("Cleo", "Night Drive"),
    });
  });

  it("are left alone in another workspace", async () => {
    const mine = await setup();
    const theirs = await setup();
    await db().update(track).set({ title: "Night Drive" }).where(eq(track.id, theirs.trackId));
    const elsewhere: ChangedWords[] = [
      { trackId: theirs.trackId },
      { contactId: theirs.contactIds[0] ?? "" },
      { messageId: await theirs.idOf("Ana") },
      "profile",
    ];
    for (const changed of elsewhere) await rewriteSharedDrafts(mine.workspaceId, changed);
    expect(await theirs.bodies()).toMatchObject({ Ana: says("Ana", "Nigth Drive") });
  });

  it("from before this was remembered are compared with the shared message, as before", async () => {
    const { workspaceId, campaignId, idOf, bodies, retitle } = await setup();
    await saveMessageText(workspaceId, await idOf("Ben"), {
      subject: "For Ben",
      body: "Ben\n{{listen_link}}",
    });
    await db().update(message).set({ ownText: null }).where(eq(message.workspaceId, workspaceId));

    await retitle("Nigth Drive");
    expect(await bodies()).toMatchObject({ Ben: "Ben\n{{listen_link}}" });
    expect(await saveCampaignTemplate(workspaceId, campaignId, SHARED)).toMatchObject({
      rendered: 2,
      personal: 1,
    });
    // Now it is known which ones follow.
    await retitle("Night Drive");
    expect(await bodies()).toEqual({
      Ana: says("Ana", "Night Drive"),
      Ben: "Ben\n{{listen_link}}",
      Cleo: says("Cleo", "Night Drive"),
    });
  });
});
