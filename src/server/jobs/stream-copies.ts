import type { Logger } from "@/lib/logger";

/*
 * The lighter MP3 copies that listening pages stream instead of uploaded
 * WAV, FLAC and AIFF files.
 * A sweep every minute picks up new uploads; the run at worker start also
 * makes the copies of files uploaded before this existed. Then the same sweep
 * cuts the shorts of pool tracks, makes the copies that the pool plays, and
 * keeps older WAV and AIFF uploads as FLAC, so no two of them ever run at once.
 */

export const STREAM_COPY_QUEUE = "tracks.stream-copies";
export const STREAM_COPY_SCHEDULE = "* * * * *";
export const STREAM_COPY_QUEUE_OPTIONS = {
  // One run at a time, so one copy at a time: the hosted server has two cores.
  policy: "stately",
  // A run stops starting copies after 30 minutes, and one copy may take 15.
  expireInSeconds: 60 * 60,
  // A worker killed mid-copy, by an update say, would otherwise hold the only
  // place in the queue until the run expires.
  heartbeatSeconds: 60,
} as const;

export async function runStreamCopySweep(deps: {
  make: () => Promise<{ made: number; failed: number }>;
  clips: () => Promise<{ made: number; failed: number; removed: number }>;
  copies: () => Promise<{ made: number; failed: number; removed: number }>;
  pack: () => Promise<{ packed: number; kept: number; removed: number }>;
  logger: Logger;
}): Promise<void> {
  const result = await deps.make();
  // Every minute, and nearly always with nothing to do: only work is logged.
  if (result.made > 0 || result.failed > 0) deps.logger.info("stream copies made", result);
  const clips = await deps.clips();
  if (clips.made > 0 || clips.failed > 0 || clips.removed > 0) {
    deps.logger.info("shorts of pool tracks tended", clips);
  }
  const copies = await deps.copies();
  if (copies.made > 0 || copies.failed > 0 || copies.removed > 0) {
    deps.logger.info("copies of pool tracks tended", copies);
  }
  const packing = await deps.pack();
  if (packing.packed > 0 || packing.kept > 0 || packing.removed > 0) {
    deps.logger.info("uploads kept as FLAC", packing);
  }
}

export async function prepareStreamCopies(deps: {
  clearFailures: () => Promise<number>;
  removeLeftovers: () => Promise<number>;
  logger: Logger;
}): Promise<void> {
  const retried = await deps.clearFailures();
  const leftovers = await deps.removeLeftovers();
  if (retried > 0 || leftovers > 0) {
    deps.logger.info("stream copies to try again", { retried, leftovers });
  }
}
