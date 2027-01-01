import "server-only";
import { logger } from "@/lib/logger";
import { processState } from "@/lib/process-state";
import { createRunLimit, type RunLimit } from "@/lib/run-limit";
import { flacPacker, type FlacPacker } from "@/server/audio/flac-packer";
import { MarkingError, markingTool, type MarkingTool } from "@/server/audio/marking-tool";
import { addShortMark, planMarks } from "@/server/audio/short-marks";
import { decrypt } from "@/server/crypto/encryption";
import { audioFormatOf } from "@/server/domain/audio";
import { readFlacInfo, unpackedBytes } from "@/server/domain/flac";
import { subjectOf } from "@/server/domain/campaign-subject";
import { markedFormatFor, markedFormatOf, type MarkedFormat } from "@/server/domain/leaks/marking";
import { listenerFile } from "@/server/domain/stream-copy";
import { fileNameFromUrl } from "@/server/domain/listening/http";
import {
  ensureDownloadMark,
  ensureWatermarkKey,
  getMarkPlan,
  keepMarkPlan,
  type DownloadMark,
  type MarkOwner,
} from "@/server/repositories/download-marks";
import { campaignHasDownloadLinks, getDownloadAsset } from "@/server/repositories/listen-links";
import { listReleaseTracks } from "@/server/repositories/releases";
import { getTrackAudio } from "@/server/repositories/track-audio";
import { fileDigest, fileSize, readFileBytes, saveStream } from "@/server/storage/files";
import { markedCopies, type MarkedCopyStore } from "@/server/storage/marked-copies";
import { packedKeyOf, uploadPath } from "@/server/storage/uploads";
import { createCopyLine, type CopyInLine, type CopyLine, type CopyProgress } from "./copy-line";
import { fetchDropbox, type Fetch } from "./dropbox";
import type { DownloadFile } from "./track-audio";

const log = logger.child({ component: "marked-downloads" });

/**
 * One copy is made at a time. The hosted server has 2 cores, shared with the
 * web app and with leak checks. A WAV takes some seconds and an MP3 up to half
 * a minute (docs/marked-downloads.md), and others wait for it.
 */
const RUNS_AT_ONCE = 1;
const MAX_WAIT_MS = 60_000;
const FETCH_TIMEOUT_MS = 120_000;
/** Dropbox files may be larger than uploads, but never without an end. */
const MAX_FETCHED_BYTES = 1024 ** 3;
/** MP3, OGG and FLAC can come out several times larger; a WAV stays its size. */
const GROWTH = 4;

export interface MarkingDeps {
  /** Undefined finds the server's own programs; null means there are none. */
  tool?: MarkingTool | null;
  /** The same for the program that unpacks uploads kept as FLAC. */
  packer?: FlacPacker | null;
  fetchImpl?: Fetch;
}

/** The tool to work with, or null where nothing is marked. */
export const markingToolFor = async (deps: MarkingDeps) =>
  deps.tool === undefined ? markingTool() : deps.tool;

/** Whether this server marks downloads. No screen may mention marks without it. */
export async function marksAreOn(deps: MarkingDeps = {}): Promise<boolean> {
  return (await markingToolFor(deps)) !== null;
}

interface PackedUpload {
  audioId: string;
  path: string;
  /** Of the file that comes out of it. */
  sizeBytes: number;
  format: "wav" | "aiff";
}

/** The file a recipient downloads, and the format its marked copy leaves in. */
export type DownloadSource =
  | {
      kind: "upload";
      id: string;
      file: DownloadFile;
      /** The FLAC that the file is kept as; the file itself may be gone then. */
      packed: PackedUpload | null;
      /** Null while nobody has read it. */
      soundSeconds: number | null;
      markedFormat: MarkedFormat;
    }
  | {
      kind: "dropbox";
      id: string;
      url: string;
      fileName: string;
      /** Null when the file cannot be marked, such as an archive. */
      markedFormat: MarkedFormat | null;
    };

/** A download link the artist added on purpose wins over the uploaded file. */
export async function loadDownloadSource(
  workspaceId: string,
  trackId: string,
): Promise<DownloadSource | null> {
  const asset = await getDownloadAsset(workspaceId, trackId);
  if (asset) {
    if (asset.kind !== "dropbox") return null;
    let url: string;
    try {
      url = decrypt("asset-url", asset.urlEncrypted);
    } catch (error) {
      log.warn("could not decrypt a download link", { error });
      return null;
    }
    const fileName = fileNameFromUrl(url) ?? "download";
    return {
      kind: "dropbox",
      id: asset.id,
      url,
      fileName,
      markedFormat: markedFormatFor(fileName),
    };
  }
  return loadUploadSource(workspaceId, trackId, "upload");
}

/** The uploaded file, or the MP3 that listeners hear of it. No link counts here. */
export async function loadUploadSource(
  workspaceId: string,
  trackId: string,
  which: "upload" | "mp3",
): Promise<(DownloadSource & { kind: "upload" }) | null> {
  const upload = await getTrackAudio(workspaceId, trackId);
  if (!upload) return null;
  const soundSeconds = upload.durationMs === null ? null : upload.durationMs / 1000;
  if (which === "mp3") {
    const copy = listenerFile(upload);
    return (
      copy && {
        kind: "upload",
        id: copy.storageKey,
        file: { path: uploadPath(copy.storageKey), format: "mp3" },
        packed: null,
        soundSeconds,
        markedFormat: "mp3",
      }
    );
  }
  const format = audioFormatOf(upload.contentType);
  const packedKey = upload.packedAt === null ? null : packedKeyOf(upload.storageKey);
  return {
    kind: "upload",
    id: upload.storageKey,
    file: { path: uploadPath(upload.storageKey), format },
    packed:
      packedKey !== null && (format === "wav" || format === "aiff")
        ? {
            audioId: upload.id,
            path: uploadPath(packedKey),
            sizeBytes: upload.sizeBytes,
            format,
          }
        : null,
    soundSeconds,
    markedFormat: markedFormatOf(format),
  };
}

/**
 * Whether people in this campaign can download a file that cannot be marked,
 * such as a stems archive: the artist should know that a leak of it cannot be
 * traced. For a release, one such track is enough. Never true on a server
 * that marks nothing.
 */
export async function campaignDownloadIsUnmarkable(
  workspaceId: string,
  campaign: {
    id: string;
    trackId: string | null;
    releaseId: string | null;
    allowDownload: boolean;
  },
  deps: MarkingDeps = {},
): Promise<boolean> {
  if (!(await marksAreOn(deps))) return false;
  const subject = subjectOf(campaign);
  const trackIds =
    subject.releaseId === undefined
      ? [subject.trackId]
      : (await listReleaseTracks(workspaceId, subject.releaseId)).map((row) => row.trackId);
  const sources = await Promise.all(
    trackIds.map((trackId) => loadDownloadSource(workspaceId, trackId)),
  );
  if (!sources.some((source) => source !== null && source.markedFormat === null)) return false;
  return campaign.allowDownload || campaignHasDownloadLinks(workspaceId, campaign.id);
}

export type PreparedDownload =
  | { kind: "marked"; markId: string; file: DownloadFile & { format: MarkedFormat } }
  /**
   * Sent as it is: no marking programs here, or a file they cannot read. With
   * the uploaded file, or null for one behind a link.
   */
  | { kind: "unmarked"; file: DownloadFile | null }
  | { kind: "failed" };

interface MarkingState {
  /** Copies being made, by name, so requests for the same one share a run. */
  making: Map<string, { copy: Promise<string>; progress: () => CopyProgress | null }>;
  runs: RunLimit;
  /** The same order as the runs. */
  line: CopyLine;
}

const state = () =>
  processState<MarkingState>("marked-downloads", () => ({
    making: new Map(),
    runs: createRunLimit(RUNS_AT_ONCE, { maxWaitMs: MAX_WAIT_MS }),
    line: createCopyLine(),
  }));

/** Puts the whole file behind a Dropbox link into a work file. */
async function fetchToFile(url: string, file: string, fetchImpl: Fetch): Promise<number> {
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  const upstream = await fetchDropbox(url, null, signal, fetchImpl);
  if (!upstream.ok) throw new Error(`audio host did not serve the file: ${upstream.failure}`);
  if (upstream.response.status !== 200 || upstream.response.body === null) {
    throw new Error("audio host did not serve the whole file");
  }
  const saved = await saveStream(upstream.response.body, file, MAX_FETCHED_BYTES);
  if (!saved.ok) throw new Error(`could not keep the file to mark: ${saved.error}`);
  return saved.sizeBytes;
}

/**
 * An upload kept as FLAC as the file it was, the same bytes. Kept for a day
 * like a marked copy, so a campaign's downloads share it. Only ever called
 * inside a run, so never twice at once.
 */
async function unpackedUpload(
  source: DownloadSource & { kind: "upload" },
  store: MarkedCopyStore,
  deps: MarkingDeps,
): Promise<DownloadFile> {
  const { packed, file } = source;
  if (packed === null) return file;
  const { format, sizeBytes } = packed;
  const name = store.copyName({ markId: packed.audioId, source: source.id, format });
  const kept = await store.find(name);
  if (kept !== null) return { path: kept, format };
  const packer = deps.packer === undefined ? await flacPacker() : deps.packer;
  if (packer === null) throw new Error("the flac program is missing");
  if (!(await store.makeRoom(sizeBytes, new Date()))) {
    throw new Error("the disk is too full to unpack an upload");
  }
  const output = await store.newWorkFile();
  try {
    await packer.unpack({ input: packed.path, output });
    if ((await fileSize(output)) !== sizeBytes) throw new Error("an upload did not unpack whole");
    return { path: await store.keep(output, name), format };
  } finally {
    await store.discard(output);
  }
}

interface CopyJob {
  workspaceId: string;
  trackId: string;
  mark: DownloadMark;
  source: DownloadSource;
  format: MarkedFormat;
  place: CopyInLine;
}

/** Where this file carries short marks: listened through once, then remembered. */
async function planFor(
  { workspaceId, trackId, source, place }: CopyJob,
  input: string,
  tool: MarkingTool,
) {
  // A link can be given another file at any time; an upload never changes.
  const audio = source.kind === "upload" ? source.id : await fileDigest(input);
  const kept = await getMarkPlan(workspaceId, trackId, audio);
  if (kept) {
    place.skip("listen");
    return kept;
  }
  const plan = await planMarks(tool, input, (second) => place.heard("listen", second));
  return keepMarkPlan(workspaceId, audio, { trackId, ...plan });
}

/**
 * Marks a few short windows and leaves the rest of the master alone. Where
 * that cannot be read back, the mark runs from start to end: a file that can
 * be marked is marked, or not sent.
 */
async function markInto(
  job: CopyJob,
  input: string,
  output: string,
  store: MarkedCopyStore,
  tool: MarkingTool,
): Promise<void> {
  const { format } = job;
  const key = await ensureWatermarkKey(job.workspaceId);
  try {
    const plan = await planFor(job, input, tool);
    const mark = job.mark.shortMark;
    const { heard } = job.place;
    const short = { input, output, format, key, mark, plan, files: store, heard };
    if (await addShortMark(tool, short)) return;
    log.info("no short mark could be read back, so the whole file was marked");
  } catch (error) {
    if (!(error instanceof MarkingError) || error.reason !== "failed") throw error;
    log.warn("short marks did not work, so the whole file was marked", { error });
  }
  await tool.add({ input, output, format, key, mark: job.mark.mark });
}

/** How much room the copy may take, at most. */
async function copyRoom({ source }: CopyJob, input: string, size: number): Promise<number> {
  if (source.kind === "upload") {
    const { format } = source.file;
    if (format === "wav" || format === "aiff") return size;
    // Quiet music packs far smaller than GROWTH allows for; the file says how far.
    if (format === "flac") {
      const flac = await readFlacInfo(size, (from, length) => readFileBytes(input, from, length));
      if (flac.ok) return unpackedBytes(flac.info);
    }
  }
  return size * GROWTH;
}

async function makeCopy(
  job: CopyJob,
  copyName: string,
  store: MarkedCopyStore,
  tool: MarkingTool,
  deps: MarkingDeps,
): Promise<string> {
  const fetched = job.source.kind === "dropbox" ? await store.newWorkFile() : null;
  const output = await store.newWorkFile();
  try {
    const input =
      job.source.kind === "upload" ? (await unpackedUpload(job.source, store, deps)).path : fetched;
    if (input === null) throw new Error("nothing to mark");
    const size =
      job.source.kind === "dropbox"
        ? await fetchToFile(job.source.url, input, deps.fetchImpl ?? fetch)
        : await fileSize(input);
    if (size === null) throw new Error("the uploaded file is missing from storage");
    if (!(await store.makeRoom(await copyRoom(job, input, size), new Date()))) {
      throw new Error("the disk is too full for a marked copy");
    }
    await markInto(job, input, output, store, tool);
    if (!(await fileSize(output))) throw new MarkingError("failed");
    return await store.keep(output, copyName);
  } finally {
    await store.discard(output);
    if (fetched !== null) await store.discard(fetched);
  }
}

/**
 * Gets the file for one recipient ready: their own marked copy, made now or
 * kept from before. A file that can be marked is either marked or not sent;
 * this is the only place that decides it.
 */
export async function prepareDownload(
  job: {
    workspaceId: string;
    owner: MarkOwner;
    trackId: string;
    source: DownloadSource;
    /** Longer than usual, for somebody who sees how far the copy is. */
    maxWaitMs?: number;
    /** Called before the copy is made, with a way to ask how far it is. */
    onProgress?: (progress: () => CopyProgress | null) => void;
  },
  deps: MarkingDeps = {},
): Promise<PreparedDownload> {
  const { source } = job;
  const tool = await markingToolFor(deps);
  if (tool === null || source.markedFormat === null) {
    if (source.kind === "dropbox") return { kind: "unmarked", file: null };
    if (source.packed === null) return { kind: "unmarked", file: source.file };
    try {
      const file = await state().runs.run(() => unpackedUpload(source, markedCopies(), deps));
      return { kind: "unmarked", file };
    } catch (error) {
      log.warn("could not unpack an upload, so the download was not sent", { error });
      return { kind: "failed" };
    }
  }
  const format = source.markedFormat;
  try {
    const store = markedCopies();
    const mark = await ensureDownloadMark(job.workspaceId, job.owner, job.trackId);
    const copyName = store.copyName({ markId: mark.id, source: source.id, format });
    const { making, runs, line } = state();
    let run = making.get(copyName);
    if (!run) {
      let place: CopyInLine | null = null;
      const copy = (async () => {
        const kept = await store.find(copyName);
        if (kept !== null) return kept;
        const soundSeconds = source.kind === "upload" ? source.soundSeconds : null;
        const mine = line.join({ soundSeconds, format });
        place = mine;
        let isMade = false;
        try {
          const { workspaceId, trackId } = job;
          const made = await runs.run(
            () => {
              mine.start();
              const copyJob = { workspaceId, trackId, mark, source, format, place: mine };
              return makeCopy(copyJob, copyName, store, tool, deps);
            },
            job.maxWaitMs === undefined ? {} : { maxWaitMs: job.maxWaitMs },
          );
          isMade = true;
          return made;
        } finally {
          mine.leave(isMade);
        }
      })().finally(() => making.delete(copyName));
      run = { copy, progress: () => place?.progress() ?? null };
      making.set(copyName, run);
    }
    job.onProgress?.(run.progress);
    return { kind: "marked", markId: mark.id, file: { path: await run.copy, format } };
  } catch (error) {
    log.warn("could not make a marked copy, so the download was not sent", { error });
    return { kind: "failed" };
  }
}
