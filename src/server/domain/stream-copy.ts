import { AUDIO_CONTENT_TYPES } from "./audio";

/*
 * Listening pages and the artist's players stream a lighter MP3 copy of an
 * uploaded WAV, made in the background. Downloads always give the original.
 */

/** An MP3 is already light, so it is streamed as it is, never encoded again. */
export function needsStreamCopy(contentType: string): boolean {
  return contentType === AUDIO_CONTENT_TYPES.wav;
}

export interface StreamFile {
  storageKey: string;
  contentType: string;
}

/**
 * The files to stream, best first. The page asks for the copy only when it
 * had one as it was made: a player that started on the original keeps asking
 * for ranges of the original, even once a copy exists.
 */
export function streamSources(
  audio: StreamFile & { streamKey: string | null },
  copyWanted: boolean,
): StreamFile[] {
  const original = { storageKey: audio.storageKey, contentType: audio.contentType };
  return audio.streamKey === null || !copyWanted
    ? [original]
    : [{ storageKey: audio.streamKey, contentType: AUDIO_CONTENT_TYPES.mp3 }, original];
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
