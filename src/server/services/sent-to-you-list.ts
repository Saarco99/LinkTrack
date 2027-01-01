import "server-only";
import { signListenSession } from "@/server/crypto/listening";
import { playLimitReached } from "@/server/domain/listening/access";
import { sentKeyOf } from "@/server/domain/sent-to-you";
import { listStreamAssets, type StoredAsset } from "@/server/repositories/listen-links";
import { listSentTo, type SentRow } from "@/server/repositories/sent-to-you";
import { listTrackAudio, type TrackAudioView } from "@/server/repositories/track-audio";
import { trackPlayer, type ListenPlayer } from "./listening";
import { findOwnOptOuts } from "./suppression";

/** The list "Sent to you" itself. Whose a promo is, is asked in `linksSentTo` alone. */

export const SENT_PAGE_SIZE = 20;
/** Far more than anybody has open at once: a link closes by itself. */
const MOST_ROWS = 500;

/** What the list plays by itself: one track with LinkTrack's own player. */
export interface SentPlay {
  player: Extract<ListenPlayer, { kind: "audio" }>;
  /** Signed, and nothing is stored of it until somebody presses play. */
  sessionId: string;
}

export interface SentPromo extends Pick<
  SentRow,
  "title" | "version" | "artist" | "isRelease" | "isOut" | "sentAt" | "expiresAt" | "rating"
> {
  /** Stands for the token in every address of the promo. */
  key: string;
  artworkSrc: string | null;
  isNew: boolean;
  played: boolean;
  /** Null: its page has more to it than the list can show, so a press opens that. */
  play: SentPlay | null;
  /** They sent it to their own address: nothing counts, like a visit of their page. */
  isOwn: boolean;
}

/** The ids, by the workspace they belong to. */
function byWorkspace<Row extends { workspaceId: string }>(
  rows: readonly Row[],
  idOf: (row: Row) => string | null,
): [workspaceId: string, ids: string[]][] {
  const groups = new Map<string, string[]>();
  for (const row of rows) {
    const id = idOf(row);
    if (id !== null) groups.set(row.workspaceId, [...(groups.get(row.workspaceId) ?? []), id]);
  }
  return [...groups];
}

async function withoutOptOuts(rows: SentRow[]): Promise<SentRow[]> {
  const optedOut = await Promise.all(
    byWorkspace(rows, (row) => row.contactId).map(([workspaceId, ids]) =>
      findOwnOptOuts(workspaceId, ids),
    ),
  );
  const gone = new Set(optedOut.flatMap((found) => [...found.keys()]));
  return rows.filter(({ contactId }) => !gone.has(contactId));
}

type Files = Map<string, { upload?: TrackAudioView; asset?: StoredAsset }>;

/** The sound of every single track that is not out. */
async function filesOf(rows: readonly SentRow[]): Promise<Files> {
  const files: Files = new Map();
  await Promise.all(
    byWorkspace(rows, (row) => (row.isOut ? null : row.trackId)).map(
      async ([workspaceId, trackIds]) => {
        const [uploads, assets] = await Promise.all([
          listTrackAudio(workspaceId, trackIds),
          listStreamAssets(workspaceId, trackIds),
        ]);
        for (const id of trackIds)
          files.set(id, { upload: uploads.get(id), asset: assets.get(id) });
      },
    ),
  );
  return files;
}

function playOf(row: SentRow, isOwn: boolean, files: Files, now: Date): SentPlay | null {
  const file = row.trackId === null ? undefined : files.get(row.trackId);
  if (!file || (!isOwn && playLimitReached(row))) return null;
  const sessionId = signListenSession(row.linkId, now);
  const audio = `/l/${sentKeyOf(row.linkId)}/audio`;
  // As on the listening page: a play that started may go on past the limit.
  const src = row.playLimit === null ? audio : `${audio}?${new URLSearchParams({ s: sessionId })}`;
  const player = trackPlayer(src, file.upload, file.asset);
  return player.kind === "audio" ? { player, sessionId } : null;
}

/** What the list knows about each promo, for "Download my data". */
export async function sentPromosData(userId: string, now: Date = new Date()) {
  const rows = await withoutOptOuts(await listSentTo(userId, now, MOST_ROWS));
  return rows.map((row) => ({
    title: row.title,
    version: row.version,
    artist: row.artist,
    sentAt: row.sentAt,
    endsAt: row.expiresAt,
    opened: row.opened,
    plays: row.plays,
    rating: row.rating,
  }));
}

/** One page of the list, the newest first. The caller checked `sentToYouStanding`. */
export async function listSentPromos(
  who: { userId: string; workspaceId: string },
  page: number,
  now: Date = new Date(),
): Promise<{ promos: SentPromo[]; hasMore: boolean }> {
  const all = await withoutOptOuts(await listSentTo(who.userId, now, MOST_ROWS));
  const start = (page - 1) * SENT_PAGE_SIZE;
  const rows = all.slice(start, start + SENT_PAGE_SIZE);
  const files = await filesOf(rows);
  return {
    promos: rows.map((row) => {
      const isOwn = row.workspaceId === who.workspaceId;
      return {
        key: sentKeyOf(row.linkId),
        title: row.title,
        version: row.version,
        artist: row.artist,
        isRelease: row.isRelease,
        isOut: row.isOut,
        artworkSrc: artworkSrcOf(row),
        sentAt: row.sentAt,
        expiresAt: row.expiresAt,
        isNew: !row.opened && !isOwn,
        played: row.plays > 0,
        rating: row.rating,
        play: playOf(row, isOwn, files, now),
        isOwn,
      };
    }),
    hasMore: all.length > start + SENT_PAGE_SIZE,
  };
}

function artworkSrcOf({ linkId, isRelease, artworkTrackId }: SentRow): string | null {
  if (artworkTrackId === null) return null;
  const src = `/l/${sentKeyOf(linkId)}/artwork`;
  return isRelease ? `${src}?${new URLSearchParams({ track: artworkTrackId })}` : src;
}
