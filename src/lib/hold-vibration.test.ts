import { describe, expect, it } from "vitest";
import { holdPulses } from "./hold-vibration";

const pulsesOf = (pattern: number[]) => pattern.filter((_, index) => index % 2 === 0);
const pausesOf = (pattern: number[]) => pattern.filter((_, index) => index % 2 === 1);
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

describe("holdPulses", () => {
  it.each([900, 2000, 5000])("fills a hold of %i ms and ends before it does", (duration) => {
    const pattern = holdPulses(duration);
    expect(sum(pattern)).toBeLessThanOrEqual(duration);
    // The last pulse is close enough to the end to lead into the final buzz.
    expect(sum(pattern)).toBeGreaterThan(duration - 200);
    expect(pattern.every((ms) => Number.isInteger(ms) && ms > 0)).toBe(true);
    // Ends on a pulse: a pause at the end would do nothing.
    expect(pattern.length % 2).toBe(1);
  });

  it("gets stronger and faster", () => {
    const pattern = holdPulses(2000);
    const [pulses, pauses] = [pulsesOf(pattern), pausesOf(pattern)];
    expect(pulses).toEqual([...pulses].sort((a, b) => a - b));
    expect(pauses).toEqual([...pauses].sort((a, b) => b - a));
    expect(pulses.at(-1)).toBeGreaterThan(pulses[0] ?? 0);
    expect(pauses.at(-1)).toBeLessThan(pauses[0] ?? 0);
  });

  it("gives nothing for a hold too short to feel", () => {
    expect(holdPulses(0)).toEqual([]);
    expect(holdPulses(-5)).toEqual([]);
  });
});
