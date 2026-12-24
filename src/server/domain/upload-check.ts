import { audioLimits, type AudioFormat } from "./audio";
import { leadingId3Size } from "./audio-tags";
import { readAiffSound, type SoundProblem } from "./aiff";
import { flacIsWhole, readFlacInfo, unpackedBytes } from "./flac";
import type { ReadPart } from "./pcm-levels";

/*
 * The second look at an upload, once all of it has arrived: its first bytes
 * said what it is, this says whether LinkTrack can work with it.
 */

export type UploadProblem = SoundProblem | "too_long";
export type UploadCheck = { ok: true; format: AudioFormat } | { ok: false; problem: UploadProblem };

async function checkFlac(fileSize: number, read: ReadPart, start: number): Promise<UploadCheck> {
  const flac = await readFlacInfo(fileSize, read, start);
  if (!flac.ok) return flac;
  const { frames, sampleRate } = flac.info;
  if (
    unpackedBytes(flac.info) > audioLimits.maxUnpackedBytes ||
    (frames / sampleRate) * 1000 > audioLimits.maxDurationMs
  ) {
    return { ok: false, problem: "too_long" };
  }
  return (await flacIsWhole(fileSize, read, flac.info))
    ? { ok: true, format: "flac" }
    : { ok: false, problem: "damaged" };
}

/**
 * FLAC and AIFF are checked here, because people hear nothing until the
 * server has unpacked them. WAV and MP3 play as they are, as they always did.
 */
export async function checkUpload(
  format: AudioFormat,
  fileSize: number,
  read: ReadPart,
): Promise<UploadCheck> {
  if (format === "flac") return checkFlac(fileSize, read, 0);
  if (format === "aiff") {
    const sound = await readAiffSound(fileSize, read);
    return sound.ok ? { ok: true, format } : sound;
  }
  if (format === "mp3") {
    // Some programs put an MP3's tag in front of a FLAC.
    const tag = leadingId3Size(await read(0, 10));
    const magic = tag > 0 ? String.fromCharCode(...(await read(tag, 4))) : "";
    if (magic === "fLaC") return checkFlac(fileSize, read, tag);
  }
  return { ok: true, format };
}
