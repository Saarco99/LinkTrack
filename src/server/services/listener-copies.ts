import "server-only";
import { eq } from "drizzle-orm";
import { processState } from "@/lib/process-state";
import { createRateLimiter } from "@/lib/rate-limit";
import { signDownload, verifyDownload } from "@/server/crypto/listening";
import { db } from "@/server/db/client";
import { listenerProfile } from "@/server/db/schema";
import type { PoolDownloadFile } from "@/server/domain/pool-download";
import { recordMarkedDownload } from "@/server/repositories/download-marks";
import type { DownloadTrackDetails } from "@/server/repositories/listen-links";
import type { CopyProgress } from "./copy-line";
import { sendDownloadFile, unavailableResponse } from "./listening-media";
import { loadUploadSource, prepareDownload, type MarkingDeps } from "./marked-downloads";
import { tooMany } from "./pool";

/*
 * A listener's own copy of a track, marked like those of private links: how it
 * is made, counted and sent. Who may have one is the rule of each kind of pool
 * (pool-downloads.ts, private-pool-downloads.ts).
 */

type Transaction = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];
export type Executor = Pick<Transaction, "select">;

/** A track that somebody may download right now. */
export interface OpenDownload {
  workspaceId: string;
  downloadFile: PoolDownloadFile;
  details: DownloadTrackDetails;
}

/** One kind of pool. `id` is where the track is in it. */
export interface DownloadsOf {
  /** Null for everybody and everything else, whatever the reason. */
  find: (reader: Executor, userId: string, id: string) => Promise<OpenDownload | null>;
  /** Whether this account may start one more now. */
  mayStart: (reader: Executor, userId: string) => Promise<boolean>;
  /** Asked with `find` every few seconds while the file goes out. */
  isShutOut: (userId: string) => Promise<boolean>;
  count: (
    tx: Transaction,
    download: OpenDownload & { userId: string; id: string },
  ) => Promise<void>;
  /** The route of the file. */
  path: (id: string) => string;
  /** The page to go back to when there is no copy. */
  page: (id: string) => string;
}

/** Making a copy costs the server seconds, and a grant could be used over and over. */
const limiter = processState("pool-download-limit", () =>
  createRateLimiter({ limit: 60, windowMs: 60_000 }),
);

/**
 * One copy at a time for each listener. All copies of this server are made in
 * one queue, so somebody who starts many would keep everybody else waiting.
 */
const preparing = processState(
  "pool-download-preparing",
  () => new Map<string, { id: string; progress: () => CopyProgress | null }>(),
);
/** They see how many copies are made before theirs, so they may wait longer than a page that only loads. */
const MAX_WAIT_MS = 5 * 60_000;

export type CopyStart =
  { ok: true; location: string } | { ok: false; reason: "unavailable" | "not_prepared" };
const UNAVAILABLE: CopyStart = { ok: false, reason: "unavailable" };

/** A grant is for one track and one listener; the other places that sign grants name a link. */
const grantFor = (id: string, userId: string) => ({ linkId: id, trackId: userId });

/**
 * Gets the listener's own copy ready, counts the download and gives an address
 * that works for a few minutes, for them alone. It counts after the copy is
 * there, so nothing that failed shows as a download. Everything is asked again
 * with the listener held, so that many requests at once cannot pass the day's
 * number.
 */
export async function startCopy(
  downloads: DownloadsOf,
  { userId, id, signal }: { userId: string; id: string; signal?: AbortSignal },
  deps: MarkingDeps = {},
): Promise<CopyStart> {
  if (!limiter.hit(userId).allowed) return UNAVAILABLE;
  const [found, mayStart] = await Promise.all([
    downloads.find(db(), userId, id),
    downloads.mayStart(db(), userId),
  ]);
  if (!found || !mayStart) return UNAVAILABLE;
  const { workspaceId, downloadFile } = found;
  const { trackId } = found.details;
  const source = await loadUploadSource(workspaceId, trackId, downloadFile);
  if (!source) return UNAVAILABLE;
  // No await between the two lines, and held to the end also when nobody waits any more.
  if (preparing.has(userId)) return { ok: false, reason: "not_prepared" };
  preparing.set(userId, { id, progress: () => null });
  const onProgress = (progress: () => CopyProgress | null) =>
    void preparing.set(userId, { id, progress });
  const owner = { listenerUserId: userId };
  const prepared = await prepareDownload(
    { workspaceId, owner, trackId, source, maxWaitMs: MAX_WAIT_MS, onProgress },
    deps,
  ).finally(() => preparing.delete(userId));
  if (prepared.kind === "failed") return { ok: false, reason: "not_prepared" };
  // Nobody waits for it any more, so nobody gets it.
  if (signal?.aborted) return UNAVAILABLE;
  const counted = await db().transaction(async (tx) => {
    await tx
      .select({ userId: listenerProfile.userId })
      .from(listenerProfile)
      .where(eq(listenerProfile.userId, userId))
      .for("no key update");
    if (!(await downloads.mayStart(tx, userId))) return false;
    const still = await downloads.find(tx, userId, id);
    if (!still) return false;
    await downloads.count(tx, { ...still, userId, id });
    if (prepared.kind === "marked") {
      await recordMarkedDownload(workspaceId, prepared.markId, new Date(), tx);
    }
    return true;
  });
  if (!counted) return UNAVAILABLE;
  const { expires, signature } = signDownload(grantFor(id, userId));
  const query = new URLSearchParams({ expires: String(expires), signature });
  return { ok: true, location: `${downloads.path(id)}?${query}` };
}

/** How far the copy is that this listener waits for; null when none is being made, or it is not known yet. */
export function readCopyProgress(userId: string, id: string): CopyProgress | null {
  const mine = preparing.get(userId);
  return mine?.id === id ? mine.progress() : null;
}

export interface CopyRequest {
  userId: string;
  id: string;
  expires: string | null;
  signature: string | null;
  range: string | null;
  tagComment?: string;
  headers?: Headers;
  signal?: AbortSignal;
}

/**
 * The file itself. The permission is asked again, also while it goes out: when
 * the artist changes their mind, or the track leaves the pool, it ends.
 */
export async function sendCopy(
  downloads: DownloadsOf,
  input: CopyRequest,
  deps: MarkingDeps = {},
): Promise<Response> {
  const { userId, id } = input;
  if (!verifyDownload(grantFor(id, userId), input)) return unavailableResponse();
  if (!limiter.hit(userId).allowed) return tooMany();
  const found = await downloads.find(db(), userId, id);
  if (!found) return unavailableResponse();
  const { workspaceId, details, downloadFile } = found;
  const source = await loadUploadSource(workspaceId, details.trackId, downloadFile);
  if (!source) return unavailableResponse();
  return sendDownloadFile(
    {
      ...input,
      workspaceId,
      owner: { listenerUserId: userId },
      details,
      source,
      retryPath: downloads.page(id),
      mayGoOn: async () => {
        const [still, isShutOut] = await Promise.all([
          downloads.find(db(), userId, id),
          downloads.isShutOut(userId),
        ]);
        if (!still || isShutOut) return false;
        // "Only the MP3" counts for the uploaded file that is on its way as well.
        return downloadFile === "mp3" || still.downloadFile === "upload";
      },
    },
    deps,
  );
}
