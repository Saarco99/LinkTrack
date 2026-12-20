/**
 * Generated music-like sound, made at test time so no audio file is ever
 * committed (CLAUDE.md §8): noise over the whole spectrum whose loudness keeps
 * changing, in stereo. The marking program has nothing to hide a mark in with
 * silence or a plain tone. Another `seed` gives another sound.
 */
export function noiseWav(
  seconds: number,
  options: {
    seed?: number;
    sampleRate?: number;
    bits?: 16 | 24;
    /** How loud the sound is at a second, 1 unless given: breaks, drops and silence. */
    level?: (second: number) => number;
  } = {},
): Buffer {
  const { sampleRate = 44_100, bits = 16, level = () => 1 } = options;
  const channels = 2;
  const bytes = bits / 8;
  const frames = seconds * sampleRate;
  const sound = Buffer.alloc(frames * channels * bytes);
  const loudest = 2 ** (bits - 1) - 1;
  let state = options.seed ?? 1;
  for (let frame = 0; frame < frames; frame += 1) {
    const second = frame / sampleRate;
    const loudness = level(second) * (0.15 + 0.25 * Math.exp(-((second * 2) % 1) * 4));
    for (let channel = 0; channel < channels; channel += 1) {
      state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
      const value = Math.round((state / 2 ** 31 - 1) * loudness * loudest);
      sound.writeIntLE(value, (frame * channels + channel) * bytes, bytes);
    }
  }
  return wavOf(sound, { channels, sampleRate, bits });
}

/** Plain PCM samples with a WAV header in front. */
export function wavOf(
  sound: Buffer,
  format: { channels: number; sampleRate: number; bits: number },
): Buffer {
  const frameBytes = (format.channels * format.bits) / 8;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + sound.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(format.channels, 22);
  header.writeUInt32LE(format.sampleRate, 24);
  header.writeUInt32LE(format.sampleRate * frameBytes, 28);
  header.writeUInt16LE(frameBytes, 32);
  header.writeUInt16LE(format.bits, 34);
  header.write("data", 36);
  header.writeUInt32LE(sound.length, 40);
  return Buffer.concat([header, sound]);
}
