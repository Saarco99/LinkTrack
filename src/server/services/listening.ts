import "server-only";
import { getSessionCookie } from "better-auth/cookies";
import { clientIpFrom } from "@/lib/client-ip";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { soundCloudSecretToken, soundCloudWidgetSrc } from "@/lib/soundcloud-widget";
import { getAuth } from "@/server/auth/auth";
import { AUTH_COOKIE_PREFIX } from "@/server/auth/constants";
import { decrypt } from "@/server/crypto/encryption";
import {
  hashIp,
  signDownload,
  signListenSession,
  verifyListenSession,
} from "@/server/crypto/listening";
import {
  generateListenToken,
  hashListenToken,
  isListenTokenFormat,
  listenTokenMatches,
} from "@/server/crypto/tokens";
import {
  downloadState,
  playLimitReached,
  type DownloadState,
} from "@/server/domain/listening/access";
import { beaconSchema } from "@/server/domain/listening/beacon";
import type { FeedbackInput, WillPlay } from "@/server/domain/listening/feedback";
import { isListenLinkOpen } from "@/server/domain/listening/links";
import { classifyUserAgent } from "@/server/domain/listening/user-agent";
import { deriveFirstName, listenPageUrl } from "@/server/domain/merge-fields";
import { recordBeacon, recordDownload } from "@/server/repositories/listen-activity";
import {
  findListenLinkByTokenHash,
  getDownloadAsset,
  getFeedback,
  getLinkTrack,
  getListenPageContent,
  getPrivacyNotice,
  getStreamAsset,
  saveFeedback,
  saveWillPlay,
  storeListenToken,
  type Executor,
  type FeedbackView,
  type ListenPageContent,
} from "@/server/repositories/listen-links";
import { getTrackAudio } from "@/server/repositories/track-audio";
import { isWorkspaceMember } from "./workspaces";

const log = logger.child({ component: "listening" });

export type IssueListenTokenResult =
  | { ok: true; token: string; url: string; expiresAt: Date }
  | { ok: false; error: "not_found" | "revoked" | "expired" };

/**
 * Issues a listening token for one message at the moment of delivery
 * (ADR-0003 §5): inside the send job for email, or when the artist copies an
 * assisted message. Only the hash is stored. Tokens issued before stay valid,
 * so earlier messages keep their working links, and the link's expiry is not
 * extended. The plaintext token and URL are returned once: put them in the
 * delivered message only, and never log them. Pass the caller's transaction
 * to make the token part of it.
 */
export async function issueListenToken(
  workspaceId: string,
  listenLinkId: string,
  options: { tx?: Executor; now?: Date; messageId?: string } = {},
): Promise<IssueListenTokenResult> {
  const issuedAt = options.now ?? new Date();
  const { token, hash } = generateListenToken();
  const stored = await storeListenToken(
    workspaceId,
    listenLinkId,
    { hash, issuedAt, ...(options.messageId ? { messageId: options.messageId } : {}) },
    options.tx,
  );
  if (!stored.ok) return stored;
  return {
    ok: true,
    token,
    url: listenPageUrl(env().APP_URL, token),
    expiresAt: stored.expiresAt,
  };
}

export interface OpenListenLink {
  id: string;
  workspaceId: string;
  allowDownload: boolean;
  feedbackBeforeDownload: boolean;
  playLimit: number | null;
  plays: number;
}

/**
 * Resolves a token from a URL. Malformed, unknown, never issued, expired and
 * revoked tokens all give null, and callers answer them all the same way, so
 * nobody can tell them apart (CLAUDE.md §10).
 */
export async function openListenLink(
  token: string,
  now: Date = new Date(),
): Promise<OpenListenLink | null> {
  if (!isListenTokenFormat(token)) return null;
  const link = await findListenLinkByTokenHash(hashListenToken(token));
  if (!link || !listenTokenMatches(token, link.tokenHash)) return null;
  if (!isListenLinkOpen(link, now)) return null;
  return {
    id: link.id,
    workspaceId: link.workspaceId,
    allowDownload: link.allowDownload,
    feedbackBeforeDownload: link.feedbackBeforeDownload,
    playLimit: link.playLimit,
    plays: link.plays,
  };
}

/**
 * Whether the link may hand out a file right now: it allows downloads, the
 * track has a file to give (a download link or an uploaded file), and the
 * campaign's feedback request, if any, is met.
 */
async function downloadStateOf(
  link: OpenListenLink,
  trackId: string,
  feedback: FeedbackView | null,
): Promise<DownloadState> {
  if (!link.allowDownload) return "off";
  const [asset, upload] = await Promise.all([
    getDownloadAsset(link.workspaceId, trackId),
    getTrackAudio(link.workspaceId, trackId),
  ]);
  return downloadState({
    allowDownload: link.allowDownload,
    hasFile: asset !== null || upload !== null,
    feedbackBeforeDownload: link.feedbackBeforeDownload,
    feedback,
  });
}

/**
 * The artist (any member of the link's workspace) looking at a recipient's
 * page. Their visits are never counted (ADR-0002 §5). Only requests with a
 * session cookie cost a lookup.
 */
export async function isArtistVisitor(headers: Headers, workspaceId: string): Promise<boolean> {
  if (!getSessionCookie(headers, { cookiePrefix: AUTH_COOKIE_PREFIX })) return false;
  const session = await getAuth().api.getSession({ headers });
  return session ? isWorkspaceMember(workspaceId, session.user.id) : false;
}

export type ListenPlayer =
  | { kind: "soundcloud"; src: string }
  | { kind: "audio"; src: string; peaks: number[] | null; durationMs: number | null }
  | { kind: "none" }
  /** Every play the link allows has been used. */
  | { kind: "used_up" };

export interface ListeningPage {
  /** Signed; the page sends it back with every beacon. */
  sessionId: string;
  /** The only personal data the page shows (CLAUDE.md §10). */
  firstName: string | null;
  content: Omit<ListenPageContent, "recipient">;
  player: ListenPlayer;
  download: DownloadState;
  feedback: FeedbackView | null;
  /** A workspace member is looking: nothing is counted and feedback is off. */
  artistPreview: boolean;
}

function playerFor(
  audioSrc: string,
  asset: Awaited<ReturnType<typeof getStreamAsset>>,
): ListenPlayer {
  if (!asset) return { kind: "none" };
  if (asset.kind === "dropbox") {
    return { kind: "audio", src: audioSrc, peaks: null, durationMs: null };
  }
  if (!asset.soundcloudTrackId) return { kind: "none" };
  let secretToken: string | null = null;
  if (asset.kind === "soundcloud_secret") {
    try {
      secretToken = soundCloudSecretToken(decrypt("asset-url", asset.urlEncrypted));
    } catch (error) {
      log.warn("could not decrypt a stream link", { error });
      return { kind: "none" };
    }
    if (secretToken === null) return { kind: "none" };
  }
  const src = soundCloudWidgetSrc(asset.soundcloudTrackId, secretToken);
  return src === null ? { kind: "none" } : { kind: "soundcloud", src };
}

/**
 * Everything the listening page renders, or null for a closed link. Rendering
 * records nothing: link scanners fetch pages too (ADR-0002 §4).
 */
export async function loadListeningPage(
  token: string,
  headers: Headers,
  now: Date = new Date(),
): Promise<ListeningPage | null> {
  const link = await openListenLink(token, now);
  if (!link) return null;
  const [content, feedback, artistPreview] = await Promise.all([
    getListenPageContent(link.workspaceId, link.id),
    getFeedback(link.workspaceId, link.id),
    isArtistVisitor(headers, link.workspaceId),
  ]);
  if (!content) return null;
  const [upload, streamAsset, download] = await Promise.all([
    getTrackAudio(link.workspaceId, content.trackId),
    getStreamAsset(link.workspaceId, content.trackId),
    downloadStateOf(link, content.trackId, feedback),
  ]);
  const { recipient, ...publicContent } = content;
  const sessionId = signListenSession(link.id, now);
  // With a play limit, the audio route needs the visit's session to let a
  // play that already started finish.
  const audioSrc =
    link.playLimit === null
      ? `/l/${token}/audio`
      : `/l/${token}/audio?${new URLSearchParams({ s: sessionId })}`;
  // The artist's own visits never count, so the limit never hides their player.
  const player: ListenPlayer =
    !artistPreview && playLimitReached(link)
      ? { kind: "used_up" }
      : // An uploaded file comes first: it plays in LinkTrack's own player, with no third party.
        upload
        ? { kind: "audio", src: audioSrc, peaks: upload.peaks, durationMs: upload.durationMs }
        : playerFor(audioSrc, streamAsset);
  return {
    sessionId,
    firstName: recipient ? deriveFirstName(recipient) : null,
    content: publicContent,
    player,
    download,
    feedback,
    artistPreview,
  };
}

/** The workspace's privacy text for a link, or undefined for a closed link. */
export async function loadPrivacyNotice(
  token: string,
  now: Date = new Date(),
): Promise<string | null | undefined> {
  const link = await openListenLink(token, now);
  return link ? getPrivacyNotice(link.workspaceId) : undefined;
}

export type BeaconResult = "recorded" | "ignored";

/**
 * Checks a beacon against every filter (ADR-0002 §5): an open link, a valid
 * session id signed for it, a browser that is not a known bot or scanner,
 * and a visitor who is not the artist. Then the tracking rules apply.
 */
export async function acceptBeacon(input: {
  token: string;
  body: unknown;
  headers: Headers;
  now?: Date;
}): Promise<BeaconResult> {
  const now = input.now ?? new Date();
  const link = await openListenLink(input.token, now);
  if (!link) return "ignored";
  const parsed = beaconSchema.safeParse(input.body);
  if (!parsed.success) return "ignored";
  const claim = verifyListenSession(parsed.data.sid, link.id, now);
  if (!claim) return "ignored";
  const agent = classifyUserAgent(input.headers.get("user-agent"));
  if (agent.isBot) return "ignored";
  if (await isArtistVisitor(input.headers, link.workspaceId)) return "ignored";

  const ip = clientIpFrom(input.headers);
  const outcome = await recordBeacon(link.workspaceId, link.id, {
    claim,
    beacon: parsed.data,
    uaClass: agent.uaClass,
    ipHash: ip === null ? null : hashIp(ip, now),
    now,
  });
  return outcome.accepted ? "recorded" : "ignored";
}

export type FeedbackResult =
  { ok: true; created: boolean } | { ok: false; error: "unavailable" | "preview" };

/** Saves the recipient's feedback; the artist previewing the page cannot. */
export async function submitFeedback(input: {
  token: string;
  feedback: FeedbackInput;
  signedSessionId: string | null;
  headers: Headers;
  now?: Date;
}): Promise<FeedbackResult> {
  const now = input.now ?? new Date();
  const link = await openListenLink(input.token, now);
  if (!link) return { ok: false, error: "unavailable" };
  if (await isArtistVisitor(input.headers, link.workspaceId)) {
    return { ok: false, error: "preview" };
  }
  const claim =
    input.signedSessionId === null
      ? null
      : verifyListenSession(input.signedSessionId, link.id, now);
  const saved = await saveFeedback(link.workspaceId, link.id, input.feedback, {
    sessionId: claim?.sessionId ?? null,
    now,
  });
  return saved ? { ok: true, created: saved.created } : { ok: false, error: "unavailable" };
}

/**
 * The one-tap "Will you play it?" answer; like the full form, the artist
 * previewing the page cannot give one.
 */
export async function submitWillPlay(input: {
  token: string;
  willPlay: WillPlay;
  signedSessionId: string | null;
  headers: Headers;
  now?: Date;
}): Promise<FeedbackResult> {
  const now = input.now ?? new Date();
  const link = await openListenLink(input.token, now);
  if (!link) return { ok: false, error: "unavailable" };
  if (await isArtistVisitor(input.headers, link.workspaceId)) {
    return { ok: false, error: "preview" };
  }
  const claim =
    input.signedSessionId === null
      ? null
      : verifyListenSession(input.signedSessionId, link.id, now);
  const saved = await saveWillPlay(link.workspaceId, link.id, input.willPlay, {
    sessionId: claim?.sessionId ?? null,
    now,
  });
  return saved ? { ok: true, created: saved.created } : { ok: false, error: "unavailable" };
}

export type DownloadStart = { ok: true; location: string; counted: boolean } | { ok: false };

/**
 * Logs the download, then hands out a short-lived URL for the file itself
 * (CLAUDE.md §10). Downloads are off unless the link allows them, the track
 * has a file to give, and any feedback the campaign asks for first is in.
 * Only a session a beacon created can count a download, so scanners that
 * follow the button's link count nothing.
 */
export async function startDownload(input: {
  token: string;
  signedSessionId: string | null;
  headers: Headers;
  now?: Date;
}): Promise<DownloadStart> {
  const now = input.now ?? new Date();
  const link = await openListenLink(input.token, now);
  if (!link?.allowDownload) return { ok: false };
  const linkTrack = await getLinkTrack(link.workspaceId, link.id);
  if (!linkTrack) return { ok: false };
  const feedback = link.feedbackBeforeDownload
    ? await getFeedback(link.workspaceId, link.id)
    : null;
  if ((await downloadStateOf(link, linkTrack.trackId, feedback)) !== "ready") return { ok: false };

  let counted = false;
  const claim =
    input.signedSessionId === null
      ? null
      : verifyListenSession(input.signedSessionId, link.id, now);
  if (
    claim &&
    !classifyUserAgent(input.headers.get("user-agent")).isBot &&
    !(await isArtistVisitor(input.headers, link.workspaceId))
  ) {
    counted = await recordDownload(link.workspaceId, link.id, claim.sessionId, now);
  }

  const grant = signDownload(link.id, now);
  const query = new URLSearchParams({
    expires: String(grant.expires),
    signature: grant.signature,
  });
  return { ok: true, location: `/l/${input.token}/download/file?${query}`, counted };
}
