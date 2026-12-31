import { AUDIO_CONTENT_TYPES } from "./audio";

/*
 * Listening pages and the artist's players stream an MP3 copy of an uploaded
 * WAV, FLAC or AIFF, made in the background. Listeners hear nothing else; the
 * artist may hear a WAV or FLAC before its copy is there. A download gives the
 * upload, except in the track pool, where the artist picks one of the two.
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
const STREAM_LINK_PARAM = "link";

const withMark = (src: string, name: string) => `${src}${src.includes("?") ? "&" : "?"}${name}=1`;

/** The audio address, asking for the copy when there is one. */
export function withStreamCopy(src: string, hasCopy: boolean): string {
  return hasCopy ? withMark(src, STREAM_COPY_PARAM) : src;
}

export function wantsStreamCopy(params: URLSearchParams): boolean {
  return params.get(STREAM_COPY_PARAM) === "1";
}

/**
 * The address of a player that opens on the track's Dropbox link. It says so,
 * because the page must go on with that file when an MP3 arrives meanwhile: a
 * piece of another file would break the sound.
 */
export const withStreamLink = (src: string) => withMark(src, STREAM_LINK_PARAM);

export function wantsStreamLink(params: URLSearchParams): boolean {
  return params.get(STREAM_LINK_PARAM) === "1";
}

/** How long such a page may go on once listeners have an MP3. New pages play the MP3. */
const STREAM_LINK_MS = 24 * 60 * 60 * 1000;

export const mayKeepStreamLink = (mp3Since: Date, now: Date) =>
  now.getTime() - mp3Since.getTime() < STREAM_LINK_MS;

/** Whether two of the artist's addresses are the same upload, with or without its copy. */
export function sameUpload(one: string, other: string): boolean {
  const upload = (src: string) => src.replace(/[?&]copy=1$/, "");
  return upload(one) === upload(other);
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
