import { AUDIO_CONTENT_TYPES } from "./audio";

/*
 * Listening pages and the artist's players stream a lighter MP3 copy of an
 * uploaded WAV, FLAC or AIFF, made in the background. Downloads never do.
 */

/**
 * Only some browsers play AIFF, so nobody is ever sent one: it is heard once
 * its copy is there. The others play everywhere, copy or not.
 */
const needsCopy = (contentType: string) => contentType === AUDIO_CONTENT_TYPES.aiff;

export type Playback = "ready" | "preparing" | "failed";

/** Whether an upload itself can be played yet. */
export function playbackOf(audio: {
  contentType: string;
  streamSizeBytes: number | null;
  streamFailed: boolean;
}): Playback {
  if (audio.streamSizeBytes !== null || !needsCopy(audio.contentType)) return "ready";
  return audio.streamFailed ? "failed" : "preparing";
}

/**
 * Whether a request is for the track's stream link instead of its upload:
 * there is no copy to play, or the page was made before there was one. Such a
 * page keeps the link, since another file halfway would break the sound.
 */
export const wantsStreamLink = (
  audio: { contentType: string; streamKey: string | null },
  copyWanted: boolean,
) => needsCopy(audio.contentType) && (audio.streamKey === null || !copyWanted);

export interface StreamFile {
  storageKey: string;
  contentType: string;
}

/**
 * The files to stream, best first. The page asks for the copy only when it
 * had one as it was made: a player that started on the original keeps asking
 * for ranges of the original, even once a copy exists. Nothing at all for a
 * file that people cannot play before its copy is there.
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
