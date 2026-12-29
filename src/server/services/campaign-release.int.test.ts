import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import {
  createChannelAccount,
  createPlayableTrack,
  createRelease,
  createTrack,
  createWorkspace,
} from "@tests/integration/fixtures";
import { browserHeaders } from "@tests/integration/listening-fixtures";
import {
  deleteMessages,
  MAILPIT_SMTP_HOST,
  MAILPIT_SMTP_PORT,
  waitForMessage,
} from "@tests/support/mailpit";
import { encrypt } from "@/server/crypto/encryption";
import { db } from "@/server/db/client";
import { channelAccount, message, user, workspaceMember } from "@/server/db/schema";
import type { CampaignSubject } from "@/server/domain/campaign-subject";
import { parseContactInput } from "@/server/domain/contacts/contact-input";
import { saveArtistProfile } from "@/server/repositories/artist-profile";
import { draftCampaignFromPreset, savePreset } from "@/server/repositories/campaign-presets";
import {
  addRecipients,
  approveMessages,
  createCampaign,
  getCampaign,
  getPreviewRows,
  listCampaignRecipients,
  listCampaigns,
  listRecipientCandidates,
  listRenderProblems,
  saveCampaignTemplate,
} from "@/server/repositories/campaigns";
import { createContact } from "@/server/repositories/contacts";
import { setReleaseArchived } from "@/server/repositories/releases";
import { getSentFilterOptions, listSentMessages } from "@/server/repositories/sent";
import { previewCampaignRerun, runCampaignAgain } from "./campaign-rerun";
import { emailAdapterFor } from "./email-adapters";
import { loadListeningPage } from "./listening";
import { sendNextEmail } from "./sending";

// Fictional people and example.com addresses only (CLAUDE.md §9).

const APP_URL = "https://linktrack.example.com";
const mailpitIds: string[] = [];
afterAll(() => deleteMessages(mailpitIds));

const TEMPLATE = {
  subject: "{{first_name}}, {{track}} is yours",
  body: "Hi {{first_name}},\n\n{{track}}\n{{listen_link}}",
};

/** Two tracks, a release with both, and Mara as a contact. */
async function setup() {
  const workspaceId = await createWorkspace();
  const [owner] = await db()
    .insert(user)
    .values({ name: "Nova Lights", email: `owner-${randomUUID()}@example.com` })
    .returning({ id: user.id });
  if (!owner) throw new Error("no user");
  await db().insert(workspaceMember).values({ workspaceId, userId: owner.id, role: "owner" });
  await saveArtistProfile(workspaceId, {
    displayName: "Nova Lights",
    bio: undefined,
    signature: undefined,
    links: {},
  });
  const accountId = await createChannelAccount(workspaceId, "unused-in-these-tests");
  const trackIds = [
    await createPlayableTrack(workspaceId, "Night Drive"),
    await createPlayableTrack(workspaceId, "Slow Tide"),
  ];
  const releaseId = await createRelease(workspaceId, trackIds, "Harbour Lights EP");
  const contact = parseContactInput({
    name: "Mara Example",
    email: "mara@example.com",
    tags: ["techno djs"],
  });
  if (!contact.ok) throw new Error("bad contact");
  const mara = await createContact(workspaceId, contact.contact);
  if (!mara.ok) throw new Error(mara.error);

  const campaignFor = async (subject: CampaignSubject, name = "Promo") => {
    const created = await createCampaign(
      workspaceId,
      { name, channelAccountId: accountId, linkExpiryDays: 30, allowDownload: false, ...subject },
      owner.id,
    );
    if (!created.ok) throw new Error(created.field);
    return created.id;
  };
  /** Adds Mara and marks her message sent. */
  const sendTo = async (campaignId: string) => {
    await addRecipients(workspaceId, campaignId, [mara.id], owner.id);
    await saveCampaignTemplate(workspaceId, campaignId, TEMPLATE);
    const [recipient] = await listCampaignRecipients(workspaceId, campaignId);
    await db()
      .update(message)
      .set({ state: "sent", sentAt: new Date(), approvedAt: new Date(), attempts: 1 })
      .where(and(eq(message.workspaceId, workspaceId), eq(message.id, recipient?.messageId ?? "")));
  };
  return {
    workspaceId,
    userId: owner.id,
    accountId,
    trackIds,
    releaseId,
    maraId: mara.id,
    campaignFor,
    sendTo,
  };
}

describe("a campaign on a release", () => {
  it("is made from the workspace's own release, while it is not archived", async () => {
    const { workspaceId, userId, accountId, releaseId, campaignFor } = await setup();
    const campaignId = await campaignFor({ releaseId });
    expect(await getCampaign(workspaceId, campaignId)).toMatchObject({
      trackId: null,
      releaseId,
      trackTitle: "Harbour Lights EP",
      trackVersion: null,
      trackHasSoundCloudLink: false,
    });
    expect((await listCampaigns(workspaceId)).campaigns).toMatchObject([
      { trackTitle: "Harbour Lights EP", isRelease: true },
    ]);

    const settings = {
      name: "Elsewhere",
      channelAccountId: accountId,
      linkExpiryDays: 30,
      allowDownload: false,
      releaseId,
    };
    const refused = { ok: false, field: "trackId" };
    expect(await createCampaign(await createWorkspace(), settings, userId)).toEqual(refused);
    await setReleaseArchived(workspaceId, releaseId, true);
    expect(await createCampaign(workspaceId, settings, userId)).toEqual(refused);
  });

  it("writes the release's title into each message, and no single track's details", async () => {
    const { workspaceId, userId, releaseId, maraId, campaignFor } = await setup();
    const campaignId = await campaignFor({ releaseId });
    await addRecipients(workspaceId, campaignId, [maraId], userId);
    await saveCampaignTemplate(workspaceId, campaignId, TEMPLATE);
    expect(await listCampaignRecipients(workspaceId, campaignId)).toMatchObject([
      {
        subject: "Mara, Harbour Lights EP is yours",
        body: "Hi Mara,\n\nHarbour Lights EP\n{{listen_link}}",
      },
    ]);
    expect((await getPreviewRows(workspaceId, campaignId))?.track).toEqual({
      title: "Harbour Lights EP",
      isRelease: true,
      hasSoundCloudLink: false,
    });

    // A track's own field is refused as such, not blamed on a missing value
    // the artist could never fill in (#54).
    const refused = await saveCampaignTemplate(workspaceId, campaignId, {
      ...TEMPLATE,
      body: "{{track}} at {{bpm}} BPM {{listen_link}}",
    });
    expect(refused).toMatchObject({
      ok: false,
      error: "render",
      problem: {
        error: "invalid_template",
        bodyIssues: [{ code: "track_field_in_release", field: "bpm" }],
      },
    });
    const [recipient] = await listCampaignRecipients(workspaceId, campaignId);
    expect(recipient?.body).toBe("Hi Mara,\n\nHarbour Lights EP\n{{listen_link}}");
    expect(await listRenderProblems(workspaceId, campaignId)).toEqual(new Map());
  });

  it("is delivered by email with one link to the whole release (Mailpit)", async () => {
    const { workspaceId, userId, accountId, releaseId, maraId, campaignFor } = await setup();
    await db()
      .update(channelAccount)
      .set({
        smtpHost: MAILPIT_SMTP_HOST,
        smtpPort: MAILPIT_SMTP_PORT,
        smtpSecurity: "none",
        credentialsEncrypted: encrypt(
          "credentials",
          JSON.stringify({ smtpPassword: "fixture-password" }),
        ),
      })
      .where(eq(channelAccount.id, accountId));
    const campaignId = await campaignFor({ releaseId });
    await addRecipients(workspaceId, campaignId, [maraId], userId);
    await saveCampaignTemplate(workspaceId, campaignId, TEMPLATE);
    // Nothing goes out before approval.
    const deps = {
      now: () => new Date(),
      random: () => 0,
      appUrl: APP_URL,
      adapterFor: emailAdapterFor,
    };
    expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "idle" });
    await approveMessages(workspaceId, campaignId, null, userId);
    expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "sent" });

    const caught = await waitForMessage(`to:"mara@example.com" subject:"Harbour Lights EP"`);
    mailpitIds.push(caught.id);
    expect(caught.headers.Subject).toEqual(["Mara, Harbour Lights EP is yours"]);
    expect(caught.text).toMatch(/Not for you\? Let me know here:/);
    const token = /\/l\/([A-Za-z0-9_-]{22})\b/.exec(caught.text)?.[1];
    if (!token) throw new Error("no listening link in the email");
    const page = await loadListeningPage(token, browserHeaders());
    expect(page?.tracks.map((item) => item.title)).toEqual(["Night Drive", "Slow Tide"]);
  });

  it("warns about people who already got it, or a part of it", async () => {
    const { workspaceId, trackIds, releaseId, campaignFor, sendTo } = await setup();
    const [first = "", second = ""] = trackIds;
    const warningFor = async (subject: CampaignSubject) => {
      const [candidate] = await listRecipientCandidates(
        workspaceId,
        await campaignFor(subject),
        {},
      );
      return candidate?.receivedTrack?.what ?? null;
    };
    expect(await warningFor({ releaseId })).toBeNull();

    await sendTo(await campaignFor({ trackId: first }));
    expect(await warningFor({ releaseId })).toBe("release_track");
    expect(await warningFor({ trackId: first })).toBe("track");
    expect(await warningFor({ trackId: second })).toBeNull();

    await sendTo(await campaignFor({ releaseId }));
    expect(await warningFor({ releaseId })).toBe("release");
    // They have it inside the release, so sending it alone is sending it again.
    expect(await warningFor({ trackId: second })).toBe("track");
  });

  it("can be copied, for the same release or for a track", async () => {
    const { workspaceId, userId, trackIds, releaseId, campaignFor, sendTo } = await setup();
    const campaignId = await campaignFor({ releaseId }, "EP promo");
    await sendTo(campaignId);
    expect(await previewCampaignRerun(workspaceId, campaignId)).toMatchObject({
      subject: { releaseId },
      subjectArchived: false,
      alreadyReceived: 1,
    });

    const copy = async (subject: CampaignSubject) => {
      const result = await runCampaignAgain(workspaceId, campaignId, {
        actorUserId: userId,
        formatName: (name) => `${name} (copy)`,
        recipients: "same",
        ...subject,
      });
      if (!result.ok) throw new Error(result.error);
      return getCampaign(workspaceId, result.id);
    };
    expect(await copy({ releaseId })).toMatchObject({
      name: "EP promo (copy)",
      releaseId,
      trackId: null,
    });
    expect(await copy({ trackId: trackIds[0] ?? "" })).toMatchObject({
      releaseId: null,
      trackTitle: "Night Drive",
    });

    await setReleaseArchived(workspaceId, releaseId, true);
    expect(await previewCampaignRerun(workspaceId, campaignId)).toMatchObject({
      subjectArchived: true,
    });
    await expect(copy({ releaseId })).rejects.toThrow("track_unavailable");
  });

  it("is drafted whole from a preset", async () => {
    const { workspaceId, userId, accountId, releaseId } = await setup();
    const preset = await savePreset(workspaceId, null, {
      name: "Techno DJs",
      listName: "techno djs",
      channelAccountId: accountId,
      ...TEMPLATE,
      linkExpiryDays: 14,
      allowDownload: false,
      autoDraftOnNewTrack: false,
    });
    if (!preset.ok) throw new Error(preset.error);
    const drafted = await draftCampaignFromPreset(workspaceId, preset.id, { releaseId }, userId);
    if (!drafted.ok) throw new Error(drafted.error);
    expect(drafted).toMatchObject({ added: 1, messageRefused: false });
    expect(await getCampaign(workspaceId, drafted.campaignId)).toMatchObject({
      name: "Harbour Lights EP: Techno DJs",
      releaseId,
    });
    const foreign = await createWorkspace();
    const foreignRelease = await createRelease(foreign, [
      await createTrack(foreign, "One"),
      await createTrack(foreign, "Two"),
    ]);
    expect(
      await draftCampaignFromPreset(workspaceId, preset.id, { releaseId: foreignRelease }, userId),
    ).toEqual({ ok: false, error: "trackId" });
  });

  it("keeps a track preset's words on a release, for the message step to show what to change", async () => {
    const { workspaceId, userId, accountId, releaseId } = await setup();
    const words = {
      subject: "{{first_name}}, {{track}} at {{bpm}} BPM",
      body: "Hi {{first_name}},\n\n{{track}} in {{key}}\n{{listen_link}}",
    };
    const preset = await savePreset(workspaceId, null, {
      name: "Techno DJs",
      listName: "techno djs",
      channelAccountId: accountId,
      ...words,
      linkExpiryDays: 14,
      allowDownload: false,
      autoDraftOnNewTrack: false,
    });
    if (!preset.ok) throw new Error(preset.error);
    const drafted = await draftCampaignFromPreset(workspaceId, preset.id, { releaseId }, userId);
    if (!drafted.ok) throw new Error(drafted.error);
    expect(drafted).toMatchObject({ added: 1, messageRefused: true });
    expect(await getCampaign(workspaceId, drafted.campaignId)).toMatchObject({
      subjectTemplate: words.subject,
      bodyTemplate: words.body,
    });
    // No draft is made from words that do not pass, so nothing can be approved.
    const [recipient] = await listCampaignRecipients(workspaceId, drafted.campaignId);
    expect(recipient).toMatchObject({ subject: null, body: null });
    const problems = await listRenderProblems(workspaceId, drafted.campaignId);
    expect(problems.get(recipient?.messageId ?? "")).toMatchObject({
      error: "invalid_template",
      subjectIssues: [{ code: "track_field_in_release", field: "bpm" }],
      bodyIssues: [{ code: "track_field_in_release", field: "key" }],
    });
    expect(await approveMessages(workspaceId, drafted.campaignId, null, userId)).toEqual({
      approved: 0,
    });
  });

  it("shows in Sent under its title, with its own filter next to the tracks", async () => {
    const { workspaceId, trackIds, releaseId, campaignFor, sendTo } = await setup();
    const [first = ""] = trackIds;
    await sendTo(await campaignFor({ trackId: first }));
    await sendTo(await campaignFor({ releaseId }));
    const titles = async (subject: object) =>
      (await listSentMessages(workspaceId, { page: 1, ...subject })).rows.map(
        (row) => row.trackTitle,
      );
    expect((await titles({})).sort()).toEqual(["Harbour Lights EP", "Night Drive"]);
    expect(await titles({ releaseId })).toEqual(["Harbour Lights EP"]);
    expect(await titles({ trackId: first })).toEqual(["Night Drive"]);
    const options = await getSentFilterOptions(workspaceId);
    expect(options.tracks).toEqual([{ id: first, title: "Night Drive" }]);
    expect(options.releases).toEqual([{ id: releaseId, title: "Harbour Lights EP" }]);
  });
});
