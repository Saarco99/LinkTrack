import { z } from "zod";
import { audioLimits, LEGACY_WAVEFORM_PEAK_COUNTS, type Waveform } from "./audio";

// Apart from audio.ts, which every player loads: the browser never checks a
// waveform, and Zod is a large part of a listening page's JavaScript.

const peakValues = z.array(z.number().min(0).max(1));

export const waveformSchema: z.ZodType<Waveform> = z.object({
  peaks: z.union([
    peakValues.length(audioLimits.peaks),
    ...LEGACY_WAVEFORM_PEAK_COUNTS.map((count) => peakValues.length(count)),
  ]),
  durationMs: z.number().int().min(1).max(audioLimits.maxDurationMs),
});
