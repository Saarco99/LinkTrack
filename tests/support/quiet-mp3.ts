/** Silence as an MP3 of 128 kbit/s (mono, 44.1 kHz): frames with nothing in them, which every player takes. */
export function quietMp3(seconds: number): Buffer {
  const FRAME_BYTES = 417;
  const FRAME_SECONDS = 1152 / 44_100;
  const frames = Buffer.alloc(Math.round(seconds / FRAME_SECONDS) * FRAME_BYTES);
  for (let at = 0; at < frames.length; at += FRAME_BYTES) {
    frames.set([0xff, 0xfb, 0x90, 0xc4], at);
  }
  return frames;
}
