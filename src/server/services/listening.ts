import "server-only";
import { getSessionCookie } from "better-auth/cookies";
import { cache } from "react";
import { createTranslator } from "use-intl/core";
import { z } from "zod";
import { defaultLocale } from "@/i18n/config";
import messages from "@/i18n/messages/en.json";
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
import { beaconSchema, type Beacon } from "@/server/domain/listening/beacon";
import type { WillPlay } from "@/server/domain/listening/feedback";
import type { FeedbackInput } from "@/server/domain/listening/feedback-input";
import { isListenLinkOpen } from "@/server/domain/listening/links";
import {
  soundCloudDestination,
  type SoundCloudOpenRequest,
} from "@/server/domain/listening/soundcloud";
import { classifyUserAgent } from "@/server/domain/listening/user-agent";
import { deriveFirstName, listenPageUrl } from "@/server/domain/merge-fields";
import { pressedAnswer, type SentAnswer } from "@/server/domain/page-questions";
import { releaseButtonName, releaseClickSchema } from "@/server/domain/release-day";
import { linkIdOfSentKey } from "@/server/domain/sent-to-you";
import type { AudioFormat } from "@/server/domain/audio";
import { listenerPlaybackOf, withStreamCopy, withStreamLink } from "@/server/domain/stream-copy";
import { recordMarkedDownload } from "@/server/repositories/download-marks";
import { recordBeacon, recordDownload } from "@/server/repositories/listen-activity";
import {
  findListenLinkByTokenHash,
  getDownloadAsset,
  getFeedback,
  getLinkTrack,
  getListenPageContent,
  getPrivacyNotice,
  listStreamAssets,
  listTrackAnswers,
  saveFeedback,
  saveOwnAnswer,
  saveRating,
  saveWillPlay,
  storeListenToken,
  type Executor,
  type FeedbackView,
  type ListenPageContent,
  type ListenPageTrack,
  type StoredAsset,
} from "@/server/repositories/listen-links";
import { listReleaseLinks, recordStoreClick } from "@/server/repositories/release-day";
import { getSoundCloudLinkAsset } from "@/server/repositories/track-assets";
import {
  getTrackAudio,
  listTrackAudio,
  type TrackAudioView,
} from "@/server/repositories/track-audio";
import {
  loadDownloadSource,
  marksAreOn,
  prepareDownload,
  type MarkingDeps,
} from "./marked-downloads";
import { pageForLink } from "./shown-words";
import { openSentLink } from "./sent-to-you";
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

/** Names a track of the link's release in the addresses of a listening page. */
export const TRACK_PARAM = "track";

/** A track id from a request, or null when it is none. */
function parseTrackId(value: unknown): string | null {
  const parsed = z.uuid().safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * The track an address asks for: null without one (a single track), and
 * undefined when it is not an id, which no link has a track for.
 */
export function trackParam(value: string | null | undefined): string | null | undefined {
  return value === null || value === undefined ? null : (parseTrackId(value) ?? undefined);
}

async function findLinkByToken(token: string) {
  if (!isListenTokenFormat(token)) return null;
  const link = await findListenLinkByTokenHash(hashListenToken(token));
  return link && listenTokenMatches(token, link.tokenHash) ? link : null;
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
 * Resolves a token from a URL, or the key that stands in its place for
 * somebody who is signed in (`openSentLink`). Malformed, unknown, never issued,
 * expired and revoked tokens all give null, and callers answer them all the
 * same way, so nobody can tell them apart (CLAUDE.md §10).
 */
export async function openListenLink(
  token: string,
  now: Date = new Date(),
): Promise<OpenListenLink | null> {
  const link = linkIdOfSentKey(token)
    ? await openSentLink(token, now)
    : await findLinkByToken(token);
  if (!link || !isListenLinkOpen(link, now)) return null;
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
 * openListenLink once per page render, for the layout and the parts of a
 * listening page that all need the open link. For rendering only: anything
 * that records or hands out something calls openListenLink, which always
 * reads the link's state now.
 */
export const openListenLinkForRender = cache((token: string): Promise<OpenListenLink | null> =>
  openListenLink(token),
);

/**
 * The link's one track when it is out (release day), else null. Its page is
 * then the "Out now" page, and every private part of the link (audio,
 * downloads, the SoundCloud hand-off, feedback) answers like a closed link.
 * On a link to a release (EP) the page stays, and only that track loses its
 * player and download.
 */
async function outTrackOf(link: OpenListenLink) {
  const linkTrack = await getLinkTrack(link.workspaceId, link.id);
  return linkTrack?.out ? linkTrack : null;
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

export interface OfferedDownload {
  /** The file will carry a mark unique to this recipient: the page says so. */
  downloadIsMarked: boolean;
  /** What the person gets; null when only the link's own host knows. */
  downloadFormat: AudioFormat | null;
}

export const NO_DOWNLOAD: OfferedDownload = { downloadIsMarked: false, downloadFormat: null };

/** What the page says about a track's download before anyone presses it. */
export async function describeDownload(
  workspaceId: string,
  trackId: string,
  deps: MarkingDeps,
): Promise<OfferedDownload> {
  const [marksOn, source] = await Promise.all([
    marksAreOn(deps),
    loadDownloadSource(workspaceId, trackId),
  ]);
  if (marksOn && source && source.markedFormat !== null) {
    return { downloadIsMarked: true, downloadFormat: source.markedFormat };
  }
  return {
    downloadIsMarked: false,
    downloadFormat: source?.kind === "upload" ? source.file.format : null,
  };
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
  | {
      kind: "audio";
      src: string;
      peaks: number[] | null;
      durationMs: number | null;
      /**
       * An uploaded file is on this server, so its start loads with the page and
       * play starts at once. Dropbox audio waits for play: every byte it sends
       * counts against the artist's Dropbox bandwidth.
       */
      preload?: "metadata";
    }
  /** An upload that waits for the MP3 the worker makes of it, with no link to play meanwhile. */
  | { kind: "preparing"; durationMs: number | null }
  | { kind: "none" }
  /** Every play the link allows has been used. */
  | { kind: "used_up" };

/** One track on the page: the campaign's, or one of its release's. */
export interface ListeningTrack extends ListenPageTrack, OfferedDownload {
  player: ListenPlayer;
  download: DownloadState;
  /** "Will you play it?" for this track. */
  willPlay: WillPlay | null;
  /**
   * A track of a release that is out (release day): where to find it, shown
   * instead of its player, answer and download. Empty for any other track.
   */
  storeLinks: OutNowLink[];
}

export interface ListeningPage {
  /** Signed; the page sends it back with every beacon. */
  sessionId: string;
  /** The only personal data the page shows (CLAUDE.md §10). */
  firstName: string | null;
  content: Omit<ListenPageContent, "recipient" | "tracks">;
  /** In the order they play: one, or 2 to 20 for a release. Never empty. */
  tracks: [ListeningTrack, ...ListeningTrack[]];
  feedback: FeedbackView | null;
  /** A workspace member is looking: nothing is counted and feedback is off. */
  artistPreview: boolean;
  /** The single track has a SoundCloud link: the page offers "Open in SoundCloud". */
  soundcloudLink: boolean;
}

/**
 * What plays a track. An uploaded file comes first: it plays in LinkTrack's
 * own player, with no third party. While it cannot be played, the track's
 * stream link does, when it has one that works.
 */
export function trackPlayer(
  audioSrc: string,
  upload: TrackAudioView | undefined,
  asset: StoredAsset | undefined,
): ListenPlayer {
  if (!upload) return playerFor(audioSrc, asset ?? null);
  const player = uploadPlayer(upload, audioSrc);
  if (player.kind === "audio") return player;
  const linked = playerFor(audioSrc, asset ?? null);
  return linked.kind === "none" ? player : linked;
}

/** The player of an uploaded file, at the page's own address for its sound. */
function uploadPlayer(upload: TrackAudioView, audioSrc: string): ListenPlayer {
  const { peaks, durationMs } = upload;
  switch (listenerPlaybackOf(upload)) {
    case "preparing":
      return { kind: "preparing", durationMs };
    case "failed":
      return { kind: "none" };
    case "ready":
      return {
        kind: "audio",
        src: withStreamCopy(audioSrc, upload.streamSizeBytes !== null),
        peaks,
        durationMs,
        preload: "metadata",
      };
  }
}

function playerFor(audioSrc: string, asset: StoredAsset | null): ListenPlayer {
  if (!asset) return { kind: "none" };
  if (asset.kind === "dropbox") {
    return { kind: "audio", src: withStreamLink(audioSrc), peaks: null, durationMs: null };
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
 * records nothing: link scanners fetch pages too (ADR-0002 §4). Tests pass
 * the time as `at`; the page leaves it out and shares the render's lookup.
 */
export async function loadListeningPage(
  token: string,
  headers: Headers,
  at?: Date,
  deps: MarkingDeps = {},
): Promise<ListeningPage | null> {
  const link = await (at ? openListenLink(token, at) : openListenLinkForRender(token));
  const now = at ?? new Date();
  if (!link || (await outTrackOf(link))) return null;
  const [content, feedback, answers, artistPreview] = await Promise.all([
    getListenPageContent(link.workspaceId, link.id),
    getFeedback(link.workspaceId, link.id),
    listTrackAnswers(link.workspaceId, link.id),
    isArtistVisitor(headers, link.workspaceId),
  ]);
  if (!content) return null;
  const { recipient, tracks, ...publicContent } = content;
  const trackIds = tracks.map((track) => track.trackId);
  const [uploads, streamAssets] = await Promise.all([
    listTrackAudio(link.workspaceId, trackIds),
    listStreamAssets(link.workspaceId, trackIds),
  ]);
  const sessionId = signListenSession(link.id, now);
  // The artist's own visits never count, so the limit never hides their player.
  const usedUp = !artistPreview && playLimitReached(link);
  const audioSrc = (trackId: string) => {
    const query = new URLSearchParams();
    if (content.release) query.set(TRACK_PARAM, trackId);
    // With a play limit, the audio route needs the visit's session to let a
    // play that already started finish.
    if (link.playLimit !== null) query.set("s", sessionId);
    return query.size > 0 ? `/l/${token}/audio?${query}` : `/l/${token}/audio`;
  };
  const playerOf = (trackId: string): ListenPlayer => {
    if (usedUp) return { kind: "used_up" };
    return trackPlayer(audioSrc(trackId), uploads.get(trackId), streamAssets.get(trackId));
  };
  const [first, ...others] = await Promise.all(
    tracks.map(async ({ released, ...track }): Promise<ListeningTrack> => {
      // A track of a release that is already out: its private audio is gone.
      const download = released ? "off" : await downloadStateOf(link, track.trackId, feedback);
      return {
        ...track,
        player: released ? { kind: "none" } : playerOf(track.trackId),
        download,
        ...(download === "off"
          ? NO_DOWNLOAD
          : await describeDownload(link.workspaceId, track.trackId, deps)),
        willPlay: content.release
          ? (answers.get(track.trackId) ?? null)
          : (feedback?.willPlay ?? null),
        storeLinks: released ? await outNowLinksOf(link.workspaceId, track.trackId) : [],
      };
    }),
  );
  if (!first) return null;
  return {
    sessionId,
    firstName: recipient ? deriveFirstName(recipient) : null,
    content: publicContent,
    tracks: [first, ...others],
    feedback,
    artistPreview,
    soundcloudLink:
      content.release === null && (await soundCloudUrlOf(link.workspaceId, first.trackId)) !== null,
  };
}

export interface OutNowLink {
  /** The button's place, from 1: what a press sends back. */
  store: number;
  /** The button's name; null: the page's word for "Listen". */
  label: string | null;
  url: string;
}

/** The public links of a track that is out, in button order. */
async function outNowLinksOf(workspaceId: string, trackId: string): Promise<OutNowLink[]> {
  return (await listReleaseLinks(workspaceId, trackId)).map((stored) => ({
    store: stored.position,
    label: releaseButtonName(stored),
    url: stored.url,
  }));
}

export interface OutNowPage {
  /** Signed; the page sends it back with its page view and store presses. */
  sessionId: string;
  /** The only personal data the page shows (CLAUDE.md §10). */
  firstName: string | null;
  content: Omit<ListenPageContent, "recipient" | "tracks" | "release">;
  track: ListenPageTrack;
  links: OutNowLink[];
  /** A workspace member is looking: nothing is counted. */
  artistPreview: boolean;
}

/**
 * The "Out now" page of a link whose track is out, or null (a closed link,
 * or a track that is not out). Like the listening page, rendering records
 * nothing. No audio, download or SoundCloud address is part of it.
 */
export async function loadOutNowPage(
  token: string,
  headers: Headers,
  at?: Date,
): Promise<OutNowPage | null> {
  const link = await (at ? openListenLink(token, at) : openListenLinkForRender(token));
  const now = at ?? new Date();
  if (!link) return null;
  const out = await outTrackOf(link);
  if (!out) return null;
  const [content, links, artistPreview] = await Promise.all([
    getListenPageContent(link.workspaceId, link.id),
    outNowLinksOf(link.workspaceId, out.trackId),
    isArtistVisitor(headers, link.workspaceId),
  ]);
  const track = content?.tracks[0];
  if (!content || !track) return null;
  const { recipient, artistName, artistBio, artistLinks, profileName, artistPictureId } = content;
  return {
    sessionId: signListenSession(link.id, now),
    firstName: recipient ? deriveFirstName(recipient) : null,
    content: { artistName, artistBio, artistLinks, profileName, artistPictureId },
    track,
    links,
    artistPreview,
  };
}

export type ReleaseClickResult = "recorded" | "ignored" | "unavailable";

/**
 * A press on a store button of an "Out now" page: its own event, never a
 * play (design call 6). It counts once per visit and store, through the
 * same filters as every beacon: a visit the page reported (a page view
 * first), a visible tab, no bot or scanner, and not the artist. The button
 * is a plain link to the store, so the press works whether it counts or not.
 */
export async function recordReleaseClick(input: {
  token: string;
  body: unknown;
  headers: Headers;
  now?: Date;
}): Promise<ReleaseClickResult> {
  const now = input.now ?? new Date();
  const link = await openListenLink(input.token, now);
  if (!link) return "unavailable";
  const out = await outTrackOf(link);
  if (!out) return "unavailable";
  const parsed = releaseClickSchema.safeParse(input.body);
  if (!parsed.success || !parsed.data.visible) return "ignored";
  const claim = verifyListenSession(parsed.data.sid, link.id, now);
  if (!claim) return "ignored";
  if (classifyUserAgent(input.headers.get("user-agent")).isBot) return "ignored";
  if (await isArtistVisitor(input.headers, link.workspaceId)) return "ignored";
  const pressed = (await listReleaseLinks(link.workspaceId, out.trackId)).find(
    (stored) => stored.position === parsed.data.store,
  );
  if (!pressed) return "ignored";
  const store = releaseButtonName(pressed) ?? listenWord();
  const recorded = await recordStoreClick(link.workspaceId, {
    listenLinkId: link.id,
    sessionId: claim.sessionId,
    trackId: out.trackId,
    store,
    url: pressed.url,
    now,
  });
  return recorded ? "recorded" : "ignored";
}

/** The page's word for an unnamed button, as the counts keep it: the instance language. */
function listenWord(): string {
  return createTranslator({ locale: defaultLocale, messages, namespace: "listen.outNow" })(
    "listen",
  );
}

/** What the privacy page of an open link says; null for a closed link. */
export async function loadPrivacyNotice(
  token: string,
  now: Date = new Date(),
  deps: MarkingDeps = {},
): Promise<{ notice: string | null; tellsAboutMarks: boolean } | null> {
  const link = await openListenLink(token, now);
  if (!link) return null;
  return {
    notice: await getPrivacyNotice(link.workspaceId),
    tellsAboutMarks: await marksAreOn(deps),
  };
}

export type BeaconResult = "recorded" | "ignored";

/**
 * Checks a beacon against every filter (ADR-0002 §5): a valid session id
 * signed for the open link, a browser that is not a known bot or scanner,
 * and a visitor who is not the artist. Then the tracking rules apply.
 */
async function recordFromBrowser(
  link: OpenListenLink,
  beacon: Beacon,
  headers: Headers,
  now: Date,
): Promise<BeaconResult> {
  const claim = verifyListenSession(beacon.sid, link.id, now);
  if (!claim) return "ignored";
  const agent = classifyUserAgent(headers.get("user-agent"));
  if (agent.isBot) return "ignored";
  if (await isArtistVisitor(headers, link.workspaceId)) return "ignored";

  const ip = clientIpFrom(headers);
  const outcome = await recordBeacon(link.workspaceId, link.id, {
    claim,
    beacon,
    uaClass: agent.uaClass,
    ipHash: ip === null ? null : hashIp(ip, now),
    now,
  });
  return outcome.accepted ? "recorded" : "ignored";
}

/** A listening page's beacon, for an open link only. */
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
  if (await outTrackOf(link)) {
    // An "Out now" page has nothing to play: a visit there is an open only.
    const { sid, visible, events } = parsed.data;
    const opened = events.filter((event) => event === "page_view");
    return recordFromBrowser(
      link,
      { sid, visible, events: opened, listenedMs: 0 },
      input.headers,
      now,
    );
  }
  const { track: releaseTrackId, ...beacon } = parsed.data;
  if (
    releaseTrackId !== undefined &&
    (await getLinkTrack(link.workspaceId, link.id, releaseTrackId))?.released
  ) {
    // A track of a release that is out has no player: nothing about it is a play.
    const opened = beacon.events.filter((event) => event === "page_view");
    return recordFromBrowser(
      link,
      { sid: beacon.sid, visible: beacon.visible, events: opened, listenedMs: 0 },
      input.headers,
      now,
    );
  }
  return recordFromBrowser(link, parsed.data, input.headers, now);
}

/**
 * The SoundCloud address `{{soundcloud_link}}` leads to, decrypted, or null
 * when the track has none. A secret: never log it, and hand it out only in
 * the hand-off's POST answer.
 */
async function soundCloudUrlOf(workspaceId: string, trackId: string): Promise<string | null> {
  const asset = await getSoundCloudLinkAsset(workspaceId, trackId);
  if (!asset) return null;
  try {
    return soundCloudDestination(decrypt("asset-url", asset.urlEncrypted));
  } catch (error) {
    log.warn("could not decrypt a SoundCloud link", { error });
    return null;
  }
}

/** An open link whose track has a SoundCloud link, with that link. */
async function openSoundCloudLink(
  token: string,
  now: Date,
): Promise<{ link: OpenListenLink; url: string } | null> {
  const link = await openListenLink(token, now);
  if (!link) return null;
  const linkTrack = await getLinkTrack(link.workspaceId, link.id);
  if (!linkTrack || linkTrack.out) return null;
  const url = await soundCloudUrlOf(link.workspaceId, linkTrack.trackId);
  return url === null ? null : { link, url };
}

/**
 * The hand-off page `/l/{token}/soundcloud`, or null for a closed link or a
 * track without a SoundCloud link (the same "not available" page). It renders
 * a signed session and nothing else: no SoundCloud URL, and nothing recorded,
 * because link scanners fetch it too. A session id the listening page passed
 * along (`?s=`) is reused, so its "Open in SoundCloud" button counts in the
 * visit it was pressed in.
 */
export async function loadSoundCloudHandoff(
  token: string,
  passedSessionId: string | null,
  now: Date = new Date(),
): Promise<{ sessionId: string } | null> {
  const opened = await openSoundCloudLink(token, now);
  if (!opened) return null;
  const reuse =
    passedSessionId !== null && verifyListenSession(passedSessionId, opened.link.id, now) !== null;
  return { sessionId: reuse ? passedSessionId : signListenSession(opened.link.id, now) };
}

export type SoundCloudOpenResult = { ok: true; url: string; recorded: boolean } | { ok: false };

/**
 * The press on the SoundCloud link: records `soundcloud_open` through the
 * same filters as every beacon (a visible tab, a session signed for this
 * link, no bot, not the artist), then returns where to go. The URL comes back
 * whether or not the press counted, so the artist's own preview still works.
 * `request` is null for the no-JavaScript button, which counts nothing.
 */
export async function openSoundCloud(input: {
  token: string;
  request: SoundCloudOpenRequest | null;
  headers: Headers;
  now?: Date;
}): Promise<SoundCloudOpenResult> {
  const now = input.now ?? new Date();
  const opened = await openSoundCloudLink(input.token, now);
  if (!opened) return { ok: false };
  const recorded =
    input.request === null
      ? "ignored"
      : await recordFromBrowser(
          opened.link,
          {
            sid: input.request.sid,
            visible: input.request.visible,
            events: ["soundcloud_open"],
            listenedMs: 0,
          },
          input.headers,
          now,
        );
  return { ok: true, url: opened.url, recorded: recorded === "recorded" };
}

export type FeedbackResult =
  { ok: true; created: boolean } | { ok: false; error: "unavailable" | "preview" };

/** The track of the link's release with this id, or null: anything else is refused. */
async function releaseTrackOf(link: OpenListenLink, trackId: unknown): Promise<string | null> {
  const id = parseTrackId(trackId);
  if (id === null) return null;
  return (await getLinkTrack(link.workspaceId, link.id, id))?.trackId ?? null;
}

/** LinkTrack's own words above the comment box. */
const usualCommentQuestion = (): string =>
  createTranslator({ locale: defaultLocale, messages, namespace: "listen.feedback" })("comment");

/**
 * Saves the recipient's feedback; the artist previewing the page cannot. The
 * question a comment answers comes from the words the page has now. When they
 * changed since it was opened, the person is asked to look again first.
 */
export async function submitFeedback(input: {
  token: string;
  feedback: FeedbackInput;
  /** The question the browser says it showed: only compared, never saved. */
  shownQuestion?: string | null;
  signedSessionId: string | null;
  headers: Headers;
  now?: Date;
}): Promise<FeedbackResult | { ok: false; error: "questionChanged" }> {
  const now = input.now ?? new Date();
  const link = await openListenLink(input.token, now);
  if (!link || (await outTrackOf(link))) return { ok: false, error: "unavailable" };
  if (await isArtistVisitor(input.headers, link.workspaceId)) {
    return { ok: false, error: "preview" };
  }
  const claim =
    input.signedSessionId === null
      ? null
      : verifyListenSession(input.signedSessionId, link.id, now);
  const { words, questions } = await pageForLink(link, now);
  const saved = await saveFeedback(link.workspaceId, link.id, input.feedback, {
    sessionId: claim?.sessionId ?? null,
    now,
    // A favourite that left the release in the meantime is simply not kept.
    favoriteTrackId: await releaseTrackOf(link, input.feedback.favoriteTrack),
    question: {
      current: words.comment ?? usualCommentQuestion(),
      shown: input.shownQuestion ?? null,
    },
    ownQuestions: questions,
  });
  if (saved === "questionChanged") return { ok: false, error: saved };
  return saved ? { ok: true, created: saved.created } : { ok: false, error: "unavailable" };
}

/**
 * The one-tap "Will you play it?" answer; like the full form, the artist
 * previewing the page cannot give one. On a release every track has its own
 * answer, so `trackId` says which; on a single track it is left out.
 */
export async function submitWillPlay(input: {
  token: string;
  willPlay: WillPlay;
  trackId?: string | null;
  signedSessionId: string | null;
  headers: Headers;
  now?: Date;
}): Promise<FeedbackResult> {
  const now = input.now ?? new Date();
  const link = await openListenLink(input.token, now);
  if (!link || (await outTrackOf(link))) return { ok: false, error: "unavailable" };
  if (await isArtistVisitor(input.headers, link.workspaceId)) {
    return { ok: false, error: "preview" };
  }
  const claim =
    input.signedSessionId === null
      ? null
      : verifyListenSession(input.signedSessionId, link.id, now);
  const requested = trackParam(input.trackId);
  const linkTrack =
    requested === undefined ? null : await getLinkTrack(link.workspaceId, link.id, requested);
  // A track of a release that is out takes no answer, like a single track that is out.
  if (!linkTrack || linkTrack.released) return { ok: false, error: "unavailable" };
  const saved = await saveWillPlay(link.workspaceId, link.id, input.willPlay, {
    sessionId: claim?.sessionId ?? null,
    now,
    trackId: requested ?? null,
  });
  return saved ? { ok: true, created: saved.created } : { ok: false, error: "unavailable" };
}

/** The 1 to 5 under the player of "Sent to you", under the same conditions as the form. */
export async function submitRating(input: {
  token: string;
  rating: number;
  signedSessionId: string | null;
  headers: Headers;
  now?: Date;
}): Promise<FeedbackResult> {
  const now = input.now ?? new Date();
  const link = await openListenLink(input.token, now);
  if (!link || (await outTrackOf(link))) return { ok: false, error: "unavailable" };
  if (await isArtistVisitor(input.headers, link.workspaceId)) {
    return { ok: false, error: "preview" };
  }
  const claim =
    input.signedSessionId === null
      ? null
      : verifyListenSession(input.signedSessionId, link.id, now);
  const saved = await saveRating(link.workspaceId, link.id, input.rating, {
    sessionId: claim?.sessionId ?? null,
    now,
  });
  return saved ? { ok: true, created: saved.created } : { ok: false, error: "unavailable" };
}

/**
 * A press on a button of one of the artist's own questions. The question and
 * its buttons come from the page as it is now; what the browser sends is only
 * compared with it. It never touches "Will you play it?".
 */
export async function submitOwnAnswer(input: {
  token: string;
  sent: SentAnswer;
  signedSessionId: string | null;
  headers: Headers;
  now?: Date;
}): Promise<FeedbackResult | { ok: false; error: "questionChanged" }> {
  const now = input.now ?? new Date();
  const link = await openListenLink(input.token, now);
  if (!link || (await outTrackOf(link))) return { ok: false, error: "unavailable" };
  if (await isArtistVisitor(input.headers, link.workspaceId)) {
    return { ok: false, error: "preview" };
  }
  const answer = pressedAnswer((await pageForLink(link, now)).questions, input.sent);
  if (!answer) return { ok: false, error: "questionChanged" };
  const claim =
    input.signedSessionId === null
      ? null
      : verifyListenSession(input.signedSessionId, link.id, now);
  const saved = await saveOwnAnswer(link.workspaceId, link.id, answer, {
    sessionId: claim?.sessionId ?? null,
    now,
  });
  return saved ? { ok: true, created: saved.created } : { ok: false, error: "unavailable" };
}

export type DownloadStart =
  | { ok: true; location: string; counted: boolean }
  /** `not_prepared`: the recipient's own copy could not be made just now. */
  | { ok: false; reason: "unavailable" | "not_prepared" };

const UNAVAILABLE = { ok: false, reason: "unavailable" } as const;

/**
 * Logs the download, then hands out a short-lived URL for the file itself
 * (CLAUDE.md §10). Downloads are off unless the link allows them, the track
 * has a file to give, and any feedback the campaign asks for first is in.
 * Only a session a beacon created can count a download, so scanners that
 * follow the button's link count nothing. The recipient's marked copy is made
 * before anything is counted, so a download that cannot start leaves no trace.
 */
export async function startDownload(
  input: {
    token: string;
    /** Which track of a release (`track`); left out for a single track. */
    track?: string | null;
    signedSessionId: string | null;
    headers: Headers;
    now?: Date;
  },
  deps: MarkingDeps = {},
): Promise<DownloadStart> {
  const now = input.now ?? new Date();
  const link = await openListenLink(input.token, now);
  if (!link?.allowDownload) return UNAVAILABLE;
  const releaseTrackId = trackParam(input.track);
  if (releaseTrackId === undefined) return UNAVAILABLE;
  const linkTrack = await getLinkTrack(link.workspaceId, link.id, releaseTrackId);
  if (!linkTrack || linkTrack.released) return UNAVAILABLE;
  const feedback = link.feedbackBeforeDownload
    ? await getFeedback(link.workspaceId, link.id)
    : null;
  if ((await downloadStateOf(link, linkTrack.trackId, feedback)) !== "ready") return UNAVAILABLE;
  const source = await loadDownloadSource(link.workspaceId, linkTrack.trackId);
  if (!source) return UNAVAILABLE;
  const prepared = await prepareDownload(
    {
      workspaceId: link.workspaceId,
      owner: { listenLinkId: link.id },
      trackId: linkTrack.trackId,
      source,
    },
    deps,
  );
  if (prepared.kind === "failed") return { ok: false, reason: "not_prepared" };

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
    counted = await recordDownload(link.workspaceId, link.id, claim.sessionId, now, releaseTrackId);
    if (counted && prepared.kind === "marked") {
      await recordMarkedDownload(link.workspaceId, prepared.markId, now);
    }
  }

  const grant = signDownload({ linkId: link.id, trackId: releaseTrackId }, now);
  const query = new URLSearchParams({
    ...(releaseTrackId === null ? {} : { [TRACK_PARAM]: releaseTrackId }),
    expires: String(grant.expires),
    signature: grant.signature,
  });
  return { ok: true, location: `/l/${input.token}/download/file?${query}`, counted };
}
