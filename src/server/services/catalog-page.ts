import "server-only";
import { z } from "zod";
import { clientIpFrom } from "@/lib/client-ip";
import {
  hashIp,
  signDownload,
  signListenSession,
  verifyDownload,
  verifyListenSession,
} from "@/server/crypto/listening";
import type { ArtistLinks } from "@/server/db/schema";
import {
  catalogDownloadState,
  newTrackIds,
  type CatalogDownloadState,
  type CatalogWords,
} from "@/server/domain/catalog";
import { beaconSchema } from "@/server/domain/listening/beacon";
import type { WillPlay } from "@/server/domain/listening/feedback";
import { classifyUserAgent } from "@/server/domain/listening/user-agent";
import { deriveFirstName } from "@/server/domain/merge-fields";
import { releaseButtonName } from "@/server/domain/release-day";
import { withStreamCopy } from "@/server/domain/stream-copy";
import { getCatalog } from "@/server/repositories/catalog";
import {
  getCatalogDownloadDetails,
  getCatalogPageContent,
  getCatalogTrack,
  listCatalogAnswers,
  recordCatalogBeacon,
  recordCatalogDownload,
  saveCatalogAnswer,
  type CatalogPageTrackRow,
} from "@/server/repositories/catalog-activity";
import { recordMarkedDownload } from "@/server/repositories/download-marks";
import {
  getDownloadAsset,
  getPrivacyNotice,
  listStreamAssets,
  listTracksWithDownloadAsset,
} from "@/server/repositories/listen-links";
import { listReleaseLinks } from "@/server/repositories/release-day";
import { getTrackAudio, listTrackAudio } from "@/server/repositories/track-audio";
import {
  catalogOnListenPage,
  catalogUrlForListenLink,
  openCatalogLink,
  openCatalogLinkForRender,
  type CatalogOptions,
  type OpenCatalogLink,
} from "./catalog";
import {
  downloadWillBeMarked,
  isArtistVisitor,
  openListenLink,
  openListenLinkForRender,
  playerFor,
  TRACK_PARAM,
  type BeaconResult,
  type DownloadStart,
  type ListenPlayer,
  type OutNowLink,
} from "./listening";
import {
  sendDownloadFile,
  serveArtwork,
  streamTrackAudio,
  unavailableResponse,
  type Fetch,
} from "./listening-media";
import {
  loadDownloadSource,
  marksAreOn,
  prepareDownload,
  type MarkingDeps,
} from "./marked-downloads";

/*
 * The recipient's catalog page `/c/{token}` and its parts. Every request
 * opens the link again (token, plan, opt-out, turned off, end date); a closed
 * one gets the same answer as an unknown one (CLAUDE.md §10). Rendering
 * records nothing: only beacons from the page count (ADR-0002 §4).
 */

export interface CatalogPageTrack extends CatalogPageTrackRow {
  player: ListenPlayer;
  /** The public links of a track that is out, in button order; empty otherwise. */
  releaseLinks: OutNowLink[];
  downloadState: CatalogDownloadState;
  downloadIsMarked: boolean;
  willPlay: WillPlay | null;
  /** Added since the person's last visit. */
  isNew: boolean;
}

export interface CatalogPage {
  /** Signed; the page sends it back with every beacon. */
  sessionId: string;
  /** The only personal data the page shows (CLAUDE.md §10). */
  firstName: string | null;
  words: CatalogWords;
  artistName: string | null;
  artistBio: string | null;
  artistLinks: ArtistLinks;
  artistPictureId: string | null;
  tracks: CatalogPageTrack[];
  /** A workspace member is looking: nothing is counted and answers are off. */
  artistPreview: boolean;
}

/** A track id from a request, or null when it is none. */
function trackIdOf(value: unknown): string | null {
  const parsed = z.uuid().safeParse(value);
  return parsed.success ? parsed.data : null;
}

async function hasDownloadFile(workspaceId: string, trackId: string): Promise<boolean> {
  const [asset, upload] = await Promise.all([
    getDownloadAsset(workspaceId, trackId),
    getTrackAudio(workspaceId, trackId),
  ]);
  return asset !== null || upload !== null;
}

/** Whether this person may download this track now. */
async function downloadStateOf(
  link: OpenCatalogLink,
  trackId: string,
  mode: CatalogPageTrackRow["download"],
  answered: boolean,
): Promise<CatalogDownloadState> {
  if (mode === "off") return "off";
  return catalogDownloadState(mode, {
    hasFile: await hasDownloadFile(link.workspaceId, trackId),
    answered,
  });
}

export async function loadCatalogPage(
  token: string,
  headers: Headers,
  options: CatalogOptions & { deps?: MarkingDeps } = {},
): Promise<CatalogPage | null> {
  const now = options.now ?? new Date();
  // The layout's look and the page's words open the same link in this render.
  const link =
    options.now === undefined && options.plansOn === undefined
      ? await openCatalogLinkForRender(token)
      : await openCatalogLink(token, options);
  if (!link) return null;
  const [content, answers, artistPreview, stored] = await Promise.all([
    getCatalogPageContent(link.workspaceId, link.contactId),
    listCatalogAnswers(link.workspaceId, link.id),
    isArtistVisitor(headers, link.workspaceId),
    getCatalog(link.workspaceId),
  ]);
  const trackIds = content.tracks.map((track) => track.trackId);
  const offered = content.tracks.filter((track) => track.download !== "off");
  const [uploads, streamAssets, downloadAssets] = await Promise.all([
    listTrackAudio(link.workspaceId, trackIds),
    listStreamAssets(link.workspaceId, trackIds),
    listTracksWithDownloadAsset(
      link.workspaceId,
      offered.map((track) => track.trackId),
    ),
  ]);
  const fresh = newTrackIds(content.tracks, link.lastVisitAt);
  const sessionId = signListenSession(link.id, now);
  const audioSrc = (trackId: string) =>
    `/c/${token}/audio?${new URLSearchParams({ [TRACK_PARAM]: trackId })}`;
  const tracks = await Promise.all(
    content.tracks.map(async (track): Promise<CatalogPageTrack> => {
      if (track.out) {
        // Out (release day): its store buttons instead of the private player.
        const links = await listReleaseLinks(link.workspaceId, track.trackId);
        return {
          ...track,
          player: { kind: "none" },
          releaseLinks: links.map((stored) => ({
            store: stored.position,
            label: releaseButtonName(stored),
            url: stored.url,
          })),
          downloadState: "off",
          downloadIsMarked: false,
          willPlay: answers.get(track.trackId) ?? null,
          isNew: fresh.has(track.trackId),
        };
      }
      const upload = uploads.get(track.trackId);
      const downloadState = catalogDownloadState(track.download, {
        hasFile: upload !== undefined || downloadAssets.has(track.trackId),
        answered: answers.has(track.trackId),
      });
      return {
        ...track,
        player: upload
          ? {
              kind: "audio",
              src: withStreamCopy(audioSrc(track.trackId), upload.streamSizeBytes !== null),
              peaks: upload.peaks,
              durationMs: upload.durationMs,
              preload: "metadata",
            }
          : playerFor(audioSrc(track.trackId), streamAssets.get(track.trackId) ?? null),
        releaseLinks: [],
        downloadState,
        downloadIsMarked:
          downloadState !== "off" &&
          (await downloadWillBeMarked(link.workspaceId, track.trackId, options.deps ?? {})),
        willPlay: answers.get(track.trackId) ?? null,
        isNew: fresh.has(track.trackId),
      };
    }),
  );
  return {
    sessionId,
    firstName: content.recipient ? deriveFirstName(content.recipient) : null,
    words: stored.words,
    artistName: content.profileName,
    artistBio: content.artistBio,
    artistLinks: content.artistLinks,
    artistPictureId: content.artistPictureId,
    tracks,
    artistPreview,
  };
}

/** A catalog page's beacon, through the same filters as a listening page's. */
export async function acceptCatalogBeacon(input: {
  token: string;
  body: unknown;
  headers: Headers;
  now?: Date;
}): Promise<BeaconResult> {
  const now = input.now ?? new Date();
  const link = await openCatalogLink(input.token, { now });
  if (!link) return "ignored";
  const parsed = beaconSchema.safeParse(input.body);
  if (!parsed.success) return "ignored";
  const beaconTrack = parsed.data.track
    ? await getCatalogTrack(link.workspaceId, parsed.data.track)
    : null;
  // A track that is out has no player here: nothing about it can be a play.
  const beacon = beaconTrack?.out
    ? {
        sid: parsed.data.sid,
        visible: parsed.data.visible,
        events: parsed.data.events.filter((event) => event === "page_view"),
        listenedMs: 0,
      }
    : parsed.data;
  const claim = verifyListenSession(parsed.data.sid, link.id, now);
  if (!claim) return "ignored";
  const agent = classifyUserAgent(input.headers.get("user-agent"));
  if (agent.isBot) return "ignored";
  if (await isArtistVisitor(input.headers, link.workspaceId)) return "ignored";
  const ip = clientIpFrom(input.headers);
  const outcome = await recordCatalogBeacon(link.workspaceId, link.id, {
    claim,
    beacon,
    uaClass: agent.uaClass,
    ipHash: ip === null ? null : hashIp(ip, now),
    now,
  });
  return outcome.accepted ? "recorded" : "ignored";
}

/** "Will you play it?" for one catalog track; the artist previewing the page cannot answer. */
export async function submitCatalogAnswer(input: {
  token: string;
  trackId: unknown;
  willPlay: WillPlay;
  signedSessionId: string | null;
  headers: Headers;
  now?: Date;
}): Promise<{ ok: true } | { ok: false; error: "unavailable" | "preview" }> {
  const now = input.now ?? new Date();
  const link = await openCatalogLink(input.token, { now });
  if (!link) return { ok: false, error: "unavailable" };
  if (await isArtistVisitor(input.headers, link.workspaceId)) {
    return { ok: false, error: "preview" };
  }
  const trackId = trackIdOf(input.trackId);
  const catalogTrack = trackId === null ? null : await getCatalogTrack(link.workspaceId, trackId);
  if (!catalogTrack || catalogTrack.out) return { ok: false, error: "unavailable" };
  const claim =
    input.signedSessionId === null
      ? null
      : verifyListenSession(input.signedSessionId, link.id, now);
  await saveCatalogAnswer(link.workspaceId, link.id, catalogTrack.trackId, input.willPlay, {
    sessionId: claim?.sessionId ?? null,
    now,
  });
  return { ok: true };
}

const UNAVAILABLE = { ok: false, reason: "unavailable" } as const;

/** The open link and one of its tracks a request names, or null. */
async function linkAndTrack(token: string, track: unknown, now: Date) {
  const link = await openCatalogLink(token, { now });
  if (!link) return null;
  const trackId = trackIdOf(track);
  const catalogTrack = trackId === null ? null : await getCatalogTrack(link.workspaceId, trackId);
  return catalogTrack ? { link, catalogTrack } : null;
}

/** As linkAndTrack, for the sound and the files: a track that is out has none any more. */
async function linkAndPrivateTrack(token: string, track: unknown, now: Date) {
  const found = await linkAndTrack(token, track, now);
  return found && !found.catalogTrack.out ? found : null;
}

/**
 * Logs the download, then hands out a short-lived address for the file
 * (CLAUDE.md §10), like the listening page. The person's marked copy is made
 * before anything counts, and only a session a beacon created counts.
 */
export async function startCatalogDownload(
  input: {
    token: string;
    track: unknown;
    signedSessionId: string | null;
    headers: Headers;
    now?: Date;
  },
  deps: MarkingDeps = {},
): Promise<DownloadStart> {
  const now = input.now ?? new Date();
  const found = await linkAndPrivateTrack(input.token, input.track, now);
  if (!found) return UNAVAILABLE;
  const { link, catalogTrack } = found;
  const answers = await listCatalogAnswers(link.workspaceId, link.id);
  const state = await downloadStateOf(
    link,
    catalogTrack.trackId,
    catalogTrack.download,
    answers.has(catalogTrack.trackId),
  );
  if (state !== "ready") return UNAVAILABLE;
  const source = await loadDownloadSource(link.workspaceId, catalogTrack.trackId);
  if (!source) return UNAVAILABLE;
  const prepared = await prepareDownload(
    {
      workspaceId: link.workspaceId,
      owner: { catalogLinkId: link.id },
      trackId: catalogTrack.trackId,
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
    counted = await recordCatalogDownload(
      link.workspaceId,
      link.id,
      claim.sessionId,
      catalogTrack.trackId,
      now,
    );
    if (counted && prepared.kind === "marked") {
      await recordMarkedDownload(link.workspaceId, prepared.markId, now);
    }
  }
  const grant = signDownload({ linkId: link.id, trackId: catalogTrack.trackId }, now);
  const query = new URLSearchParams({
    [TRACK_PARAM]: catalogTrack.trackId,
    expires: String(grant.expires),
    signature: grant.signature,
  });
  return { ok: true, location: `/c/${input.token}/download/file?${query}`, counted };
}

/** The file behind a grant `/c/{token}/download` handed out minutes ago. */
export async function streamCatalogDownloadFile(
  input: {
    token: string;
    track: string | null;
    expires: string | null;
    signature: string | null;
    range: string | null;
    tagComment?: string;
    headers?: Headers;
    signal?: AbortSignal;
    now?: Date;
  },
  deps: MarkingDeps = {},
): Promise<Response> {
  const now = input.now ?? new Date();
  const found = await linkAndPrivateTrack(input.token, input.track, now);
  if (!found || found.catalogTrack.download === "off") return unavailableResponse();
  const { link, catalogTrack } = found;
  if (!verifyDownload({ linkId: link.id, trackId: catalogTrack.trackId }, input, now)) {
    return unavailableResponse();
  }
  const details = await getCatalogDownloadDetails(link.workspaceId, catalogTrack.trackId);
  if (!details) return unavailableResponse();
  return sendDownloadFile(
    {
      ...input,
      workspaceId: link.workspaceId,
      owner: { catalogLinkId: link.id },
      details,
      retryPath: `/c/${input.token}/download/retry`,
    },
    deps,
  );
}

/** One catalog track's sound; any other track gets the closed answer. */
export async function streamCatalogAudio(
  input: {
    token: string;
    track: string | null;
    range: string | null;
    copyWanted?: boolean;
    signal?: AbortSignal;
    now?: Date;
  },
  fetchImpl: Fetch = fetch,
): Promise<Response> {
  const found = await linkAndPrivateTrack(input.token, input.track, input.now ?? new Date());
  if (!found) return unavailableResponse();
  return streamTrackAudio(found.link.workspaceId, found.catalogTrack.trackId, input, fetchImpl);
}

export async function streamCatalogArtwork(
  input: { token: string; track: string | null; now?: Date },
  fetchImpl: Fetch = fetch,
): Promise<Response> {
  const found = await linkAndTrack(input.token, input.track, input.now ?? new Date());
  return serveArtwork(found?.catalogTrack.artworkUrl ?? null, fetchImpl);
}

/** The privacy text behind the catalog's own notice link, while the catalog is open. */
export async function loadCatalogPrivacyNotice(
  token: string,
  deps: MarkingDeps = {},
): Promise<{ notice: string | null; tellsAboutMarks: boolean } | null> {
  const link = await openCatalogLink(token);
  if (!link) return null;
  return {
    notice: await getPrivacyNotice(link.workspaceId),
    tellsAboutMarks: await marksAreOn(deps),
  };
}

/** Whether an open listening page shows "Hear more of my music". */
export async function catalogOfListenToken(token: string): Promise<boolean> {
  const link = await openListenLinkForRender(token);
  return link !== null && (await catalogOnListenPage(link));
}

/**
 * Where `/l/{token}/catalog` sends the person: their own catalog, while both
 * pages are open. The catalog address is never in the listening page itself.
 */
export async function catalogUrlOfListenToken(token: string): Promise<string | null> {
  const link = await openListenLink(token);
  return link && catalogUrlForListenLink(link);
}
