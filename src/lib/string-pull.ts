/*
 * The logo's answer to a press: its waveform is a string. Its right end is
 * pulled out of the tile, the wave unfolding into a straight line from that
 * end; the string then comes back in from the left and folds back into the
 * wave, leading end first. It arrives with speed left, so the wave swings a
 * little past its shape and settles, as a real string does.
 */

const MID_Y = 32;
const TILE = 64;
/** How far past the tile's edge the string goes before it turns around. */
const MARGIN = 6;
/** How much of the pull one point takes to straighten; smaller is a sharper fold. */
const FOLD = 0.6;
/** When the string is back in the tile and only the swing is left. */
const BACK = 0.8;
/** How far the wave swings past its shape at first, as a part of its height. */
const SWING = 0.3;

type Shape = {
  points: [number, number][];
  /** Distance along the line from its first point. */
  arc: number[];
  length: number;
  x0: number;
  x1: number;
};

const shapes = new Map<string, Shape>();

function shapeOf(d: string): Shape {
  const known = shapes.get(d);
  if (known) return known;
  const points = [...d.matchAll(/[ML]\s*(-?[\d.]+)\s+(-?[\d.]+)/g)].map((m): [number, number] => [
    Number(m[1]),
    Number(m[2]),
  ]);
  const arc = [0];
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1]!;
    const [bx, by] = points[i]!;
    arc.push(arc[i - 1]! + Math.hypot(bx - ax, by - ay));
  }
  const shape = {
    points,
    arc,
    length: arc[arc.length - 1]!,
    x0: points[0]![0],
    x1: points[points.length - 1]![0],
  };
  shapes.set(d, shape);
  return shape;
}

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const easeIn = (t: number) => t * t * t;
const easeOut = (t: number) => 1 - (1 - t) ** 3;

/** The wave's height after `s` of its settling (0 to 1): ever smaller swings around 1. */
const settling = (s: number) => 1 + SWING * Math.exp(-3 * s) * Math.sin(s * 4 * Math.PI) * (1 - s);

/** The line's path `d` at time `t` of the pull, from 0 (as drawn) to 1 (as drawn again). */
export function stringPullFrame(d: string, t: number): string {
  const { points, arc, length, x0, x1 } = shapeOf(d);
  const height = t > BACK ? settling((t - BACK) / (1 - BACK)) : 1;
  const out = points.map(([x, y], i) => {
    const u = (x - x0) / (x1 - x0);
    let straight: number;
    let straightX: number;
    let shift: number;
    if (t < 0.5) {
      // Going out, the straight string hangs from its left end.
      const p = easeIn(t / 0.5);
      straight = clamp((p * (1 + FOLD) - (1 - u)) / FOLD);
      straightX = x0 + arc[i]!;
      shift = (TILE - x0 + MARGIN) * p;
    } else {
      // Coming in, it hangs from its right end.
      const q = easeOut(clamp((t - 0.5) / (BACK - 0.5)));
      straight = clamp(((1 - q) * (1 + FOLD) - u) / FOLD);
      straightX = x1 - (length - arc[i]!);
      shift = -(x1 + MARGIN) * (1 - q);
    }
    const px = x + (straightX - x) * straight + shift;
    const py = MID_Y + (y - MID_Y) * (1 - straight) * height;
    return `${px.toFixed(2)} ${py.toFixed(2)}`;
  });
  return `M${out.join(" L")}`;
}

/** How long one pull takes. */
export const STRING_PULL_MS = 1400;
