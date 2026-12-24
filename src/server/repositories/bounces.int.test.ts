import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createChannelAccount, createWorkspace } from "@tests/integration/fixtures";
import { encrypt } from "@/server/crypto/encryption";
import { db } from "@/server/db/client";
import { contact, message, track, user } from "@/server/db/schema";
import { parseContactInput } from "@/server/domain/contacts/contact-input";
import { sendNextEmail, type SendingDeps } from "@/server/services/sending";
import { saveArtistProfile } from "./artist-profile";
import { saveDetectedBounce } from "./bounces";
import { getCampaignReport } from "./campaign-report";
import {
  addRecipientChannels,
  addRecipients,
  approveMessages,
  createCampaign,
  listCampaignRecipients,
  listRecipientCandidates,
  saveCampaignTemplate,
} from "./campaigns";
import { getContactTimeline } from "./contact-timeline";
import { createContact, getContact, updateContact } from "./contacts";
import { listSentMessages } from "./sent";

// Fictional people and example.com addresses only (CLAUDE.md §9). A fake
// adapter stands in for the mail server; nothing is delivered.

const deps = (now: Date): SendingDeps => ({
  now: () => now,
  random: () => 0,
  appUrl: "https://linktrack.example.com",
  adapterFor: () => ({
    channel: "email",
    mode: "automatic",
    send: async (outgoing) => ({
      kind: "sent",
      providerMessageId: `<${outgoing.messageId}@example.com>`,
    }),
  }),
});

async function setup() {
  const workspaceId = await createWorkspace();
  const [owner] = await db()
    .insert(user)
    .values({ name: "Nova Lights", email: `owner-${randomUUID()}@example.com` })
    .returning({ id: user.id });
  if (!owner) throw new Error("no user");
  await saveArtistProfile(workspaceId, {
    displayName: "Nova Lights",
    bio: undefined,
    signature: undefined,
    links: {},
  });
  const [trackRow] = await db()
    .insert(track)
    .values({ workspaceId, title: "Night Drive" })
    .returning({ id: track.id });
  if (!trackRow) throw new Error("no track");
  const accountId = await createChannelAccount(
    workspaceId,
    encrypt("credentials", JSON.stringify({ smtpPassword: "fixture-password" })),
  );
  const newCampaign = async (name: string) => {
    const created = await createCampaign(
      workspaceId,
      {
        name,
        trackId: trackRow.id,
        channelAccountId: accountId,
        linkExpiryDays: 30,
        allowDownload: false,
      },
      owner.id,
    );
    if (!created.ok) throw new Error(created.field);
    await saveCampaignTemplate(workspaceId, created.id, {
      subject: "{{track}}",
      body: "Hi {{first_name}},\n{{listen_link}}",
    });
    return created.id;
  };
  const email = `kai-${randomUUID()}@example.com`;
  const parsed = parseContactInput({
    name: "Kai Example",
    email,
    soundcloudUrl: "https://soundcloud.com/kai-example",
  });
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  const saved = await createContact(workspaceId, parsed.contact);
  if (!saved.ok) throw new Error(saved.error);
  return { workspaceId, accountId, userId: owner.id, contactId: saved.id, email, newCampaign };
}

describe("bounces", () => {
  it("shows a bounce on Sent, in the report and timeline, and holds the address back", async () => {
    const { workspaceId, accountId, userId, contactId, email, newCampaign } = await setup();
    const firstCampaign = await newCampaign("Night Drive promo");
    await addRecipients(workspaceId, firstCampaign, [contactId], userId);
    await approveMessages(workspaceId, firstCampaign, null, userId);
    const sentAt = new Date("2026-12-16T09:00:00Z");
    expect(await sendNextEmail(workspaceId, accountId, deps(sentAt))).toMatchObject({
      kind: "sent",
    });
    const [sent] = await listCampaignRecipients(workspaceId, firstCampaign);
    const messageId = sent?.messageId ?? "";

    const bouncedAt = new Date("2026-12-16T09:05:00Z");
    const bounce = { reason: "address_unknown", status: "5.1.1" } as const;
    expect(await saveDetectedBounce(workspaceId, { messageId, bounce, bouncedAt })).toBe(true);
    // A second report for the same email changes nothing.
    expect(await saveDetectedBounce(workspaceId, { messageId, bounce, bouncedAt })).toBe(false);

    // Sent page: the bounced filter finds it, with the plain reason.
    const page = await listSentMessages(workspaceId, { page: 1, result: "bounced" });
    expect(page.rows.map((row) => [row.id, row.state, row.bounceReason])).toEqual([
      [messageId, "sent", "address_unknown"],
    ]);
    const attention = await listSentMessages(workspaceId, { page: 1, result: "needs_attention" });
    expect(attention.rows.map((row) => row.id)).toEqual([messageId]);

    // Campaign review and report.
    const [reviewed] = await listCampaignRecipients(workspaceId, firstCampaign);
    expect(reviewed?.bounce).toEqual({ at: bouncedAt, reason: "address_unknown" });
    const report = await getCampaignReport(workspaceId, firstCampaign);
    expect(report?.messages.map((row) => row.bounceReason)).toEqual(["address_unknown"]);

    // Contact page and timeline.
    expect((await getContact(workspaceId, contactId))?.emailBouncedAt).toEqual(bouncedAt);
    const timeline = await getContactTimeline(workspaceId, contactId);
    expect(timeline).toContainEqual(
      expect.objectContaining({
        kind: "bounced",
        reason: "address_unknown",
        happenedAt: bouncedAt,
      }),
    );

    // A new campaign: email is held back and says why; SoundCloud still works.
    const secondCampaign = await newCampaign("Night Drive, second try");
    const [candidate] = await listRecipientCandidates(workspaceId, secondCampaign, {});
    expect(candidate?.channels).toMatchObject({
      email: "address_bounced",
      soundcloud: "available",
    });
    expect(candidate?.block).toBeNull();
    expect(candidate?.defaultChannel).toBe("soundcloud");
    expect(
      await addRecipientChannels(
        workspaceId,
        secondCampaign,
        [{ contactId, channel: "email" }],
        userId,
      ),
    ).toEqual({ added: 0, skipped: 1 });

    // A new address starts clean.
    const changed = parseContactInput({
      name: "Kai Example",
      email: `kai-new-${randomUUID()}@example.com`,
      soundcloudUrl: "https://soundcloud.com/kai-example",
    });
    if (!changed.ok) throw new Error("fixture");
    expect(await updateContact(workspaceId, contactId, changed.contact, userId)).toMatchObject({
      ok: true,
    });
    expect((await getContact(workspaceId, contactId))?.emailBouncedAt).toBeNull();
    const [again] = await listRecipientCandidates(workspaceId, secondCampaign, {});
    expect(again?.channels.email).toBe("available");
    // The old bounce stays on the old message, as a record of what happened.
    expect((await listCampaignRecipients(workspaceId, firstCampaign))[0]?.bounce).not.toBeNull();
    expect(email).not.toBe(changed.contact.email);
  });

  it("keeps a draft to a bounced address from approval and from sending", async () => {
    const { workspaceId, accountId, userId, contactId, email, newCampaign } = await setup();
    const campaignId = await newCampaign("Night Drive promo");
    await addRecipientChannels(workspaceId, campaignId, [{ contactId, channel: "email" }], userId);
    // The address bounces elsewhere after the draft was written.
    await db()
      .update(contact)
      .set({ emailBouncedAt: new Date("2026-12-15T10:00:00Z") })
      .where(eq(contact.id, contactId));
    const [draft] = await listCampaignRecipients(workspaceId, campaignId);
    expect(draft?.addressBounced).toBe(true);
    expect(await approveMessages(workspaceId, campaignId, null, userId)).toEqual({ approved: 0 });

    // Approved before the bounce came in: the send job holds it back.
    await db().update(contact).set({ emailBouncedAt: null }).where(eq(contact.id, contactId));
    expect(await approveMessages(workspaceId, campaignId, null, userId)).toEqual({ approved: 1 });
    await db()
      .update(contact)
      .set({ emailBouncedAt: new Date("2026-12-15T10:00:00Z") })
      .where(eq(contact.id, contactId));
    expect(
      await sendNextEmail(workspaceId, accountId, deps(new Date("2026-12-16T09:00:00Z"))),
    ).toEqual({ kind: "continue" });
    const [row] = await db()
      .select({ state: message.state, errorCode: message.errorCode, toAddress: message.toAddress })
      .from(message)
      .where(eq(message.id, draft?.messageId ?? ""));
    expect(row).toEqual({ state: "cancelled", errorCode: "address_bounced", toAddress: email });
  });
});
