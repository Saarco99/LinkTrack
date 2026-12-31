import { AUDIO_CONTENT_TYPES } from "./audio";

/*
 * Listening pages and the artist's players stream an MP3 copy of an uploaded
 * WAV, FLAC or AIFF, made in the background. Listeners hear nothing else; the
 * artist may hear a WAV or FLAC before its copy is there. Downloads never give
 * the copy.
 */

/** Only some browsers play AIFF, so not even its artist is sent one. */
const needsCopy = (contentType: string) => contentType === AUDIO_CONTENT_TYPES.aiff;

export type Playback = "ready" | "preparing" | "failed";

interface PlayedAudio {
  contentType: string;
  streamSizeBytes: number | null;
  streamFailed: boolean;
}

const copyState = ({ streamSizeBytes, streamFailed }: PlayedAudio): Playback =>
  streamSizeBytes !== null ? "ready" : streamFailed ? "failed" : "preparing";

/** Whether the artist can play an upload yet. */
export const playbackOf = (audio: PlayedAudio): Playback =>
  needsCopy(audio.contentType) ? copyState(audio) : "ready";

/** Whether listeners can: only an MP3, which the copy is, or the upload itself. */
export const listenerPlaybackOf = (audio: PlayedAudio): Playback =>
  audio.contentType === AUDIO_CONTENT_TYPES.mp3 ? "ready" : copyState(audio);

export interface StreamFile {
  storageKey: string;
  contentType: string;
}

/** The one file listeners get of an upload; null while there is none for them. */
export function listenerFile(audio: StreamFile & { streamKey: string | null }): StreamFile | null {
  if (audio.contentType === AUDIO_CONTENT_TYPES.mp3) {
    return { storageKey: audio.storageKey, contentType: audio.contentType };
  }
  return audio.streamKey === null
    ? null
    : { storageKey: audio.streamKey, contentType: AUDIO_CONTENT_TYPES.mp3 };
}

/**
 * The files the artist's own player gets, best first. The page asks for the
 * copy only when there was one as the page was made: a player that started on
 * the original keeps asking for ranges of the original, even once a copy
 * exists. Nothing at all for a file that browsers cannot play before then.
 */
export function streamSources(
  audio: StreamFile & {
    streamKey: string | null;
    /** The FLAC that a WAV or AIFF is kept as, once there is one. */
    packedKey: string | null;
    originalRemoved: boolean;
  },
  copyWanted: boolean,
): StreamFile[] {
  // Every browser plays FLAC, so it stands in for the upload it was made of.
  const packed =
    audio.packedKey === null
      ? []
      : [{ storageKey: audio.packedKey, contentType: AUDIO_CONTENT_TYPES.flac }];
  const original = audio.originalRemoved
    ? packed
    : [{ storageKey: audio.storageKey, contentType: audio.contentType }];
  const copy =
    audio.streamKey === null
      ? []
      : [{ storageKey: audio.streamKey, contentType: AUDIO_CONTENT_TYPES.mp3 }];
  if (needsCopy(audio.contentType)) return [...copy, ...packed];
  return copyWanted ? [...copy, ...original] : original;
}

export const STREAM_COPY_PARAM = "copy";

/** The audio address, asking for the copy when there is one. */
export function withStreamCopy(src: string, hasCopy: boolean): string {
  if (!hasCopy) return src;
  return `${src}${src.includes("?") ? "&" : "?"}${STREAM_COPY_PARAM}=1`;
}

export function wantsStreamCopy(params: URLSearchParams): boolean {
  return params.get(STREAM_COPY_PARAM) === "1";
}

/** The artist's own players. A new file gets a new address, so no old one is replayed. */
export function trackAudioSrc(
  trackId: string,
  audio: { id: string; streamSizeBytes: number | null },
): string {
  return withStreamCopy(
    `/api/tracks/${trackId}/audio?v=${audio.id}`,
    audio.streamSizeBytes !== null,
  );
}
