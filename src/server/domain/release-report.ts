import type { WillPlay } from "./listening/feedback";
import type { MessageState } from "./message-state";

/** One track of a release on the campaign's report. */
export interface ReportTrack {
  id: string;
  title: string;
  version: string | null;
  /** It left the release after people listened to it. */
  removed: boolean;
}

/** What one recipient did on one track of a release. */
export interface TrackListening {
  /** Visits that played it. */
  plays: number;
  maxDepthPercent: number;
  completed: boolean;
  downloads: number;
  willPlay: WillPlay | null;
}

/** The part of a campaign report row that the per-track numbers need. */
export interface ReleaseReportMessage {
  recipientName: string;
  state: MessageState;
  tracks: ReadonlyMap<string, TrackListening>;
  favoriteTrackId: string | null;
}

export interface ReleaseTrackListener extends TrackListening {
  name: string;
  favorite: boolean;
}

export interface ReleaseTrackSummary {
  track: ReportTrack;
  /** People, not plays: someone who played it five times counts once. */
  played: number;
  completed: number;
  downloaded: number;
  willPlay: number;
  favorites: number;
  /** Everyone who did something with this track, the most attentive first. */
  listeners: ReleaseTrackListener[];
}

const NOTHING: TrackListening = {
  plays: 0,
  maxDepthPercent: 0,
  completed: false,
  downloads: 0,
  willPlay: null,
};

export function reportTrackName({ title, version }: Pick<ReportTrack, "title" | "version">) {
  return version ? `${title} (${version})` : title;
}

/**
 * The release's numbers track by track, over the same messages as the
 * campaign's totals: only those that were sent.
 */
export function summarizeReleaseTracks(
  tracks: readonly ReportTrack[],
  messages: readonly ReleaseReportMessage[],
): ReleaseTrackSummary[] {
  const sent = messages.filter((message) => message.state === "sent");
  return tracks.map((track) => {
    const listeners = sent
      .map((message) => ({
        ...(message.tracks.get(track.id) ?? NOTHING),
        name: message.recipientName,
        favorite: message.favoriteTrackId === track.id,
      }))
      .filter(
        (listener) =>
          listener.plays > 0 ||
          listener.downloads > 0 ||
          listener.willPlay !== null ||
          listener.favorite,
      )
      .sort((a, b) => b.maxDepthPercent - a.maxDepthPercent || a.name.localeCompare(b.name));
    return {
      track,
      played: listeners.filter((listener) => listener.plays > 0).length,
      completed: listeners.filter((listener) => listener.completed).length,
      downloaded: listeners.filter((listener) => listener.downloads > 0).length,
      willPlay: listeners.filter((listener) => listener.willPlay === "yes").length,
      favorites: listeners.filter((listener) => listener.favorite).length,
      listeners,
    };
  });
}
