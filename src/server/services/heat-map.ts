import "server-only";
import { buildHeatMap, type HeatMap } from "@/server/domain/listening/heat-map";
import { listHeardSessions } from "@/server/repositories/heat-map";
import { getTrackAudio } from "@/server/repositories/track-audio";
import { getTrack } from "@/server/repositories/tracks";

export interface ListeningHeatMap {
  map: HeatMap;
  /** The uploaded file's waveform, drawn under the colours; null without an upload. */
  peaks: number[] | null;
}

/**
 * The listening heat map of a track: across all its campaigns and releases, or
 * for one campaign. The caller has checked that the member belongs to the
 * workspace; every query here is scoped by it.
 */
export async function loadListeningHeatMap(
  workspaceId: string,
  trackId: string,
  campaignId?: string,
): Promise<ListeningHeatMap | null> {
  const [track, audio, sessions] = await Promise.all([
    getTrack(workspaceId, trackId),
    getTrackAudio(workspaceId, trackId),
    listHeardSessions(workspaceId, { trackId, ...(campaignId ? { campaignId } : {}) }),
  ]);
  if (!track) return null;
  // The uploaded file's measured length first; the length typed in the
  // track's details otherwise.
  const durationMs =
    audio?.durationMs ?? (track.durationSeconds === null ? null : track.durationSeconds * 1000);
  return {
    map: buildHeatMap({ durationMs, fileLengthMs: audio?.durationMs ?? null, sessions }),
    peaks: audio?.peaks ?? null,
  };
}
