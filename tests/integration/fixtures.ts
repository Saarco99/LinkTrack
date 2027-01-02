import { randomBytes, randomUUID } from "node:crypto";
import { expect } from "vitest";
import { blindIndex } from "@/server/crypto/blind-index";
import { encrypt } from "@/server/crypto/encryption";
import { generateListenToken } from "@/server/crypto/tokens";
import { db } from "@/server/db/client";
import { pgErrorCode } from "@/server/db/errors";
import {
  artistPage,
  artistPageDay,
  artistPageAddress,
  artistPagePart,
  artistPageReport,
  artistPicture,
  artistProfile,
  campaignPreset,
  auditLog,
  campaign,
  campaignRecipient,
  catalog,
  catalogEvent,
  catalogFormerToken,
  catalogLink,
  catalogLinkTrack,
  catalogSession,
  catalogSessionTrack,
  catalogTrack,
  channelAccount,
  contact,
  contactDuplicateDismissal,
  digestDelivery,
  downloadMark,
  erasedAddress,
  erasedAddressKey,
  feedback,
  feedbackAnswer,
  listenEvent,
  listeningLook,
  listeningWords,
  listenLink,
  listenerProfile,
  listenLinkToken,
  listenLinkTrack,
  listenSession,
  listenSessionTrack,
  markPlan,
  memberPreference,
  message,
  messageTemplate,
  messageTransition,
  pageVersion,
  release,
  releaseClick,
  releaseTrack,
  poolChart,
  poolChat,
  poolChatBlock,
  poolClip,
  poolCopy,
  poolCurve,
  poolDownload,
  poolEntry,
  poolHidden,
  poolKeep,
  poolListen,
  poolMessage,
  poolNotification,
  poolOutNow,
  poolReaction,
  poolReport,
  privatePool,
  privatePoolInvite,
  privatePoolDownload,
  privatePoolLike,
  privatePoolListen,
  privatePoolMember,
  privatePoolTakenOut,
  privatePoolTrack,
  reply,
  session,
  soundcloudCheck,
  soundcloudConnection,
  soundcloudSignal,
  soundcloudTrackResult,
  supportEntry,
  supportTicket,
  suppression,
  track,
  trackAsset,
  trackAudio,
  trackReleaseLink,
  trackReportLink,
  user,
  watermarkKey,
  workspace,
  workspaceMember,
  workspacePlanGrant,
  workspaceSubscription,
  workspaceTrafficDaily,
} from "@/server/db/schema";
import { suppressionIndexInput } from "@/server/domain/suppression";

// Fictional data only: example.com addresses and made-up names (CLAUDE.md §9).

function one<T>(rows: T[]): T {
  const [row] = rows;
  if (!row) throw new Error("insert returned no row");
  return row;
}

export async function createWorkspace(name = "Fixture workspace"): Promise<string> {
  return one(await db().insert(workspace).values({ name }).returning({ id: workspace.id })).id;
}

export async function createTrack(workspaceId: string, title = "Night Drive"): Promise<string> {
  return one(await db().insert(track).values({ workspaceId, title }).returning({ id: track.id }))
    .id;
}

/** A track people can hear: its stream is a Dropbox file (never fetched in these tests). */
export async function createPlayableTrack(
  workspaceId: string,
  title = "Night Drive",
): Promise<string> {
  const trackId = await createTrack(workspaceId, title);
  await db()
    .insert(trackAsset)
    .values({
      workspaceId,
      trackId,
      kind: "dropbox",
      purpose: "stream",
      urlEncrypted: encrypt("asset-url", "https://www.dropbox.com/scl/fi/example/stream.wav"),
      urlDisplay: "dropbox.com/…/stream.wav",
      isPrimary: true,
    });
  return trackId;
}

/** A release (an EP or album) with the given tracks, in that order. */
export async function createRelease(
  workspaceId: string,
  trackIds: readonly string[],
  title = "Night Drive EP",
): Promise<string> {
  const releaseId = one(
    await db().insert(release).values({ workspaceId, title }).returning({ id: release.id }),
  ).id;
  await db()
    .insert(releaseTrack)
    .values(
      trackIds.map((trackId, index) => ({ workspaceId, releaseId, trackId, position: index + 1 })),
    );
  return releaseId;
}

export async function createContact(
  workspaceId: string,
  email = `dj-${randomUUID()}@example.com`,
): Promise<string> {
  return one(
    await db()
      .insert(contact)
      .values({ workspaceId, name: "Avery Example", email, emailNormalized: email.toLowerCase() })
      .returning({ id: contact.id }),
  ).id;
}

export async function createChannelAccount(workspaceId: string, credentials: string) {
  return one(
    await db()
      .insert(channelAccount)
      .values({
        workspaceId,
        label: "Studio mail",
        fromName: "Nova Lights",
        fromEmail: "nova@example.com",
        smtpHost: "smtp.example.com",
        smtpPort: 587,
        smtpSecurity: "starttls",
        smtpUsername: "nova@example.com",
        credentialsEncrypted: credentials,
      })
      .returning({ id: channelAccount.id }),
  ).id;
}

/** A bought plan, as a made-up payment company would report it. */
export async function createSubscription(
  workspaceId: string,
  values: Pick<typeof workspaceSubscription.$inferInsert, "plan" | "status"> &
    Partial<typeof workspaceSubscription.$inferInsert>,
): Promise<void> {
  await db()
    .insert(workspaceSubscription)
    .values({
      provider: "fixture",
      providerCustomerId: `customer-${randomUUID()}`,
      providerSubscriptionId: `subscription-${randomUUID()}`,
      currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
      providerUpdatedAt: new Date(),
      ...values,
      workspaceId,
    });
}

/** Every domain table gets at least one row for the workspace. */
export async function createFullTree(workspaceId: string) {
  const database = db();
  const ownerId = one(
    await database
      .insert(user)
      .values({ name: "Nova Lights", email: `owner-${randomUUID()}@example.com` })
      .returning({ id: user.id }),
  ).id;
  await database.insert(workspaceMember).values({ workspaceId, userId: ownerId, role: "owner" });
  await database
    .insert(memberPreference)
    .values({ workspaceId, userId: ownerId, sentTiles: ["opened", "wentToSoundCloud"] });
  await database.insert(artistProfile).values({ workspaceId, displayName: "Nova Lights" });
  // The row only: no file is written, so nothing needs cleaning up on disk.
  await database.insert(artistPicture).values({
    workspaceId,
    publicId: randomBytes(16).toString("base64url"),
    storageKey: `${workspaceId}/${randomUUID()}.webp`,
    contentType: "image/webp",
    sizeBytes: 1024,
  });
  await database.insert(artistPage).values({ workspaceId, accent: "#ff5a36" });
  await database
    .insert(artistPageAddress)
    .values({ workspaceId, address: `a${randomUUID().slice(0, 12)}` });
  await database
    .insert(artistPagePart)
    .values({ workspaceId, kind: "text", position: 0, note: "Fictional words" });
  await database.insert(artistPageReport).values({ workspaceId, reason: "other", words: "Why" });
  await database.insert(artistPageDay).values({ workspaceId, day: "2026-06-01", visitors: 3 });
  await database.insert(listeningLook).values({
    workspaceId,
    accent: "#5ad1ff",
    background: "night",
    logoPublicId: randomBytes(16).toString("base64url"),
    logoStorageKey: `${workspaceId}/${randomUUID()}.png`,
    logoContentType: "image/png",
    logoSizeBytes: 1024,
    logoWidth: 320,
    logoHeight: 96,
    logoTone: "light",
  });
  await database
    .insert(digestDelivery)
    .values({ workspaceId, userId: ownerId, digestDate: "2026-12-15", status: "sent" });
  const optedOut = "former-fan@example.com";
  await database.insert(suppression).values({
    workspaceId,
    channel: "email",
    source: "manual",
    valueEncrypted: encrypt("suppression", optedOut),
    valueHmac: blindIndex(
      "suppression",
      suppressionIndexInput({ workspaceId, channel: "email", value: optedOut }),
    ),
  });
  const trackId = await createTrack(workspaceId);
  await database
    .insert(listenerProfile)
    .values({ userId: ownerId, publicName: "Nova", role: "producer" });
  const entryId = one(
    await database
      .insert(poolEntry)
      .values({
        workspaceId,
        trackId,
        title: "Night Drive",
        genres: ["techno"],
        endsAt: new Date(Date.now() + 14 * 86_400_000),
        rightsConfirmedBy: ownerId,
      })
      .returning({ id: poolEntry.id }),
  ).id;
  await database
    .insert(poolListen)
    .values({ entryId, workspaceId, userId: ownerId, day: "2026-12-29", bytesServed: 1 });
  await database.insert(poolHidden).values({ userId: ownerId, workspaceId, trackId });
  await database.insert(poolKeep).values({ userId: ownerId, workspaceId, entryId });
  await database
    .insert(poolReaction)
    .values({ entryId, workspaceId, userId: ownerId, likedAt: new Date() });
  await database
    .insert(poolReport)
    .values({ entryId, workspaceId, reporterUserId: ownerId, reason: "other", words: "Wrong" });
  await database
    .insert(poolChart)
    .values({ entryId, workspaceId, points: 5, workedOutAt: new Date() });
  await database
    .insert(poolClip)
    .values({ entryId, workspaceId, audioId: randomUUID(), startSeconds: 0 });
  await database.insert(poolCopy).values({ entryId, workspaceId, audioId: randomUUID() });
  await database
    .insert(poolCurve)
    .values({ entryId, workspaceId, kind: "short", audioId: randomUUID(), startMs: 0, heard: [1] });
  const chatId = one(
    await database
      .insert(poolChat)
      .values({ workspaceId, listenerUserId: ownerId })
      .returning({ id: poolChat.id }),
  ).id;
  await database.insert(poolChatBlock).values({ workspaceId, userId: ownerId });
  await database
    .insert(poolMessage)
    .values({ chatId, workspaceId, fromArtist: false, entryId, body: "Great drop." });
  await database.insert(poolDownload).values({ workspaceId, entryId, userId: ownerId });
  await database
    .insert(poolNotification)
    .values({ userId: ownerId, kind: "time_over", workspaceId, entryId });
  await database
    .insert(poolOutNow)
    .values({ trackId, workspaceId, title: "Night Drive", agreedAt: new Date() });
  const privatePoolId = one(
    await database
      .insert(privatePool)
      .values({ workspaceId, makerId: ownerId, name: "Night Crew" })
      .returning({ id: privatePool.id }),
  ).id;
  const inPrivatePool = { workspaceId, poolId: privatePoolId };
  await database.insert(privatePoolMember).values({ ...inPrivatePool, userId: ownerId });
  await database.insert(privatePoolInvite).values({
    ...inPrivatePool,
    tokenHash: generateListenToken().hash,
    invitedBy: ownerId,
    expiresAt: new Date(Date.now() + 14 * 86_400_000),
  });
  await database.insert(privatePoolTakenOut).values({ ...inPrivatePool, userId: ownerId });
  await database
    .insert(privatePoolTrack)
    .values({ ...inPrivatePool, trackId, addedBy: ownerId, statementVersion: 2 });
  await database.insert(privatePoolLike).values({ ...inPrivatePool, trackId, userId: ownerId });
  await database.insert(privatePoolDownload).values({ workspaceId, trackId, userId: ownerId });
  await database
    .insert(privatePoolListen)
    .values({ workspaceId, trackId, userId: ownerId, day: "2026-12-29", bytesServed: 1 });
  await database.insert(trackAsset).values({
    workspaceId,
    trackId,
    kind: "dropbox",
    purpose: "stream",
    urlEncrypted: encrypt("asset-url", "https://www.dropbox.com/scl/fi/example/track.wav"),
    urlDisplay: "dropbox.com/…/track.wav",
    isPrimary: true,
  });
  await database.insert(trackAudio).values({
    workspaceId,
    trackId,
    storageKey: `${workspaceId}/${randomUUID()}.wav`,
    originalName: "track.wav",
    contentType: "audio/wav",
    sizeBytes: 44,
  });
  const releaseId = await createRelease(workspaceId, [
    trackId,
    await createTrack(workspaceId, "Slow Tide"),
  ]);
  const contactId = await createContact(workspaceId);
  const lookalikeId = await createContact(workspaceId);
  const [contactAId, contactBId] =
    contactId < lookalikeId ? [contactId, lookalikeId] : [lookalikeId, contactId];
  await database.insert(contactDuplicateDismissal).values({ workspaceId, contactAId, contactBId });
  const channelAccountId = await createChannelAccount(
    workspaceId,
    encrypt("credentials", JSON.stringify({ smtpPassword: "fixture-password" })),
  );
  const campaignId = one(
    await database
      .insert(campaign)
      .values({ workspaceId, trackId, channelAccountId, name: "Promo", linkExpiryDays: 30 })
      .returning({ id: campaign.id }),
  ).id;
  await database.insert(campaignPreset).values({
    workspaceId,
    name: "Techno DJs",
    listName: "techno",
    channelAccountId,
    subjectTemplate: "{{track}}",
    bodyTemplate: "{{listen_link}}",
  });
  await database.insert(messageTemplate).values({
    workspaceId,
    name: "First contact",
    subject: "{{first_name}}, {{track}}",
    body: "{{listen_link}}",
  });
  const recipientId = one(
    await database
      .insert(campaignRecipient)
      .values({
        workspaceId,
        campaignId,
        contactId,
        channel: "email",
        displayNameSnapshot: "Avery",
      })
      .returning({ id: campaignRecipient.id }),
  ).id;
  const messageId = one(
    await database
      .insert(message)
      .values({ workspaceId, campaignRecipientId: recipientId, channelAccountId, body: "Hi" })
      .returning({ id: message.id }),
  ).id;
  await database
    .insert(messageTransition)
    .values({ workspaceId, messageId, toState: "draft", actorKind: "system" });
  await database.insert(reply).values({
    workspaceId,
    messageId,
    source: "manual",
    receivedAt: new Date(),
    snippet: "Sounds great",
  });
  const linkId = one(
    await database
      .insert(listenLink)
      .values({ workspaceId, campaignRecipientId: recipientId })
      .returning({ id: listenLink.id }),
  ).id;
  await database.insert(listenLinkToken).values({
    workspaceId,
    listenLinkId: linkId,
    tokenHash: generateListenToken().hash,
    messageId,
    issuedAt: new Date(),
  });
  await database
    .insert(erasedAddressKey)
    .values({ workspaceId, keyEncrypted: encrypt("erased-address-key", "fixture") });
  await database.insert(erasedAddress).values({
    workspaceId,
    listenLinkId: linkId,
    channel: "email",
    valueHmac: `stable.${randomBytes(16).toString("base64url")}`,
  });
  await database.insert(downloadMark).values({
    workspaceId,
    listenLinkId: linkId,
    trackId,
    mark: randomBytes(16).toString("hex"),
    shortMark: randomBytes(3).toString("hex").slice(0, 5),
  });
  await database.insert(markPlan).values({
    workspaceId,
    trackId,
    audio: "fixture-audio",
    seconds: 180,
    sets: [[10, 50, 90, 130]],
    outline: "AAEC",
  });
  await database.insert(watermarkKey).values({
    workspaceId,
    keyEncrypted: encrypt("watermark-key", randomBytes(16).toString("hex")),
  });
  const sessionId = randomUUID();
  await database.insert(listenSession).values({ id: sessionId, workspaceId, listenLinkId: linkId });
  await database
    .insert(listenEvent)
    .values({ workspaceId, listenSessionId: sessionId, type: "page_view" });
  await database
    .insert(listenSessionTrack)
    .values({ workspaceId, listenSessionId: sessionId, trackId, listenedMs: 1000 });
  await database
    .insert(listenLinkTrack)
    .values({ workspaceId, listenLinkId: linkId, trackId, plays: 1 });
  await database
    .insert(trackReleaseLink)
    .values({ workspaceId, trackId, position: 1, url: "https://example.com/night-drive" });
  await database.insert(releaseClick).values({
    workspaceId,
    listenLinkId: linkId,
    listenSessionId: sessionId,
    trackId,
    store: "Listen",
  });
  const feedbackId = one(
    await database
      .insert(feedback)
      .values({ workspaceId, listenLinkId: linkId, rating: 5, favoriteTrackId: trackId })
      .returning({ id: feedback.id }),
  ).id;
  await database.insert(feedbackAnswer).values({
    workspaceId,
    feedbackId,
    kind: "yes_maybe_no",
    question: "Would you like to sign it?",
    answer: "yes",
  });
  await database.insert(listeningWords).values({ workspaceId, words: { yes: "Spinning it" } });
  await database.insert(pageVersion).values({
    workspaceId,
    name: "Labels",
    roles: ["label"],
    words: { opening: "For your label" },
    position: 1,
  });
  await database.insert(catalog).values({ workspaceId, inEmails: true });
  await database.insert(catalogTrack).values({ workspaceId, trackId, position: 1, download: "on" });
  const catalogToken = generateListenToken();
  const catalogLinkId = one(
    await database
      .insert(catalogLink)
      .values({
        workspaceId,
        contactId,
        tokenHash: catalogToken.hash,
        tokenEncrypted: encrypt("catalog-token", catalogToken.token),
        tokenIssuedAt: new Date(),
      })
      .returning({ id: catalogLink.id }),
  ).id;
  await database
    .insert(catalogFormerToken)
    .values({ workspaceId, contactId, tokenHash: generateListenToken().hash });
  await database.insert(erasedAddress).values({
    workspaceId,
    catalogTokenHash: generateListenToken().hash,
    channel: "email",
    valueHmac: `stable.${randomBytes(16).toString("base64url")}`,
  });
  await database.insert(downloadMark).values({
    workspaceId,
    catalogLinkId,
    trackId,
    mark: randomBytes(16).toString("hex"),
    shortMark: randomBytes(3).toString("hex").slice(0, 5),
  });
  const catalogSessionId = randomUUID();
  await database
    .insert(catalogSession)
    .values({ id: catalogSessionId, workspaceId, catalogLinkId, listenedMs: 6000 });
  await database
    .insert(catalogSessionTrack)
    .values({ workspaceId, catalogSessionId, trackId, listenedMs: 6000 });
  await database
    .insert(catalogEvent)
    .values({ workspaceId, catalogSessionId, type: "play_start", trackId });
  await database
    .insert(catalogLinkTrack)
    .values({ workspaceId, catalogLinkId, trackId, plays: 1, willPlay: "yes" });
  await database
    .insert(supportEntry)
    .values({ workspaceId, trackId, contactId, kind: "radio", playedOn: "2026-12-12" });
  await database
    .insert(trackReportLink)
    .values({ workspaceId, trackId, tokenHash: generateListenToken().hash, createdBy: ownerId });
  await database
    .insert(auditLog)
    .values({ workspaceId, actorKind: "system", action: "fixture.created" });
  await database
    .insert(workspaceTrafficDaily)
    .values({ workspaceId, day: "2026-12-18", bytesServed: 1 });
  await createSubscription(workspaceId, { plan: "pro", status: "active" });
  await database
    .insert(supportTicket)
    .values({ workspaceId, userId: ownerId, message: "The player stops after one minute." });
  await database
    .insert(workspacePlanGrant)
    .values({ workspaceId, plan: "pro", note: "Beta tester" });
  await createSoundCloudFacts(workspaceId, ownerId, { trackId, contactId });
  return {
    ownerId,
    trackId,
    releaseId,
    contactId,
    channelAccountId,
    campaignId,
    recipientId,
    messageId,
    linkId,
    sessionId,
  };
}

/** A connected SoundCloud account and one finished check, for the owner's sign-in session. */
async function createSoundCloudFacts(
  workspaceId: string,
  userId: string,
  { trackId, contactId }: { trackId: string; contactId: string },
) {
  const database = db();
  const now = new Date();
  const authSessionId = one(
    await database
      .insert(session)
      .values({ userId, token: randomUUID(), expiresAt: new Date(now.getTime() + 86_400_000) })
      .returning({ id: session.id }),
  ).id;
  await database.insert(soundcloudConnection).values({
    workspaceId,
    accountUrn: "soundcloud:users:1001",
    username: "Nova Lights",
    profileUrl: "https://soundcloud.com/nova-lights",
    tokensEncrypted: encrypt(
      "credentials",
      JSON.stringify({ accessToken: "fixture-access", refreshToken: "fixture-refresh" }),
    ),
    accessExpiresAt: new Date(now.getTime() + 3_600_000),
  });
  const checkId = one(
    await database
      .insert(soundcloudCheck)
      .values({
        workspaceId,
        sessionId: authSessionId,
        state: "done",
        requestedAt: now,
        checkedAt: now,
        expiresAt: new Date(now.getTime() + 12 * 3_600_000),
        followers: 40,
      })
      .returning({ id: soundcloudCheck.id }),
  ).id;
  await database.insert(soundcloudTrackResult).values({
    workspaceId,
    checkId,
    trackId,
    state: "ok",
    likes: 3,
    reposts: 0,
    comments: 0,
    sourceUrl: "https://soundcloud.com/nova-lights",
  });
  await database
    .insert(soundcloudSignal)
    .values({ workspaceId, checkId, contactId, trackId, kind: "liked" });
}

export async function expectPgError(promise: Promise<unknown>, code: string) {
  const error = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error, `expected the query to fail with SQLSTATE ${code}`).toBeDefined();
  expect(pgErrorCode(error)).toBe(code);
}
