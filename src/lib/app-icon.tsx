import { ImageResponse } from "next/og";
import {
  KICK_LINE,
  KICK_LINE_WIDTH,
  MARK_GLOW,
  MARK_GLOW_CENTER,
  MARK_INK,
  MARK_VIEWBOX,
} from "./brand-mark";

// The same mark as app/icon.svg, drawn as vectors at the requested size.
// Home-screen icons are full-bleed, opaque squares: iOS and Android round the
// corners themselves. A maskable icon keeps the line inside the middle 80% circle,
// because Android may cut the tile into a circle or a squircle.
// Shrinks the line around the tile's centre so its far ends stay in the safe circle.
const MASKABLE_FIT = "translate(32 32) scale(0.7) translate(-32 -32)";

export function appIcon(size: number, { maskable = false } = {}): ImageResponse {
  return new ImageResponse(
    <svg width={size} height={size} viewBox={MARK_VIEWBOX} xmlns="http://www.w3.org/2000/svg">
      <defs>
        <radialGradient id="glow" {...MARK_GLOW_CENTER}>
          {MARK_GLOW.map((stop) => (
            <stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />
          ))}
        </radialGradient>
      </defs>
      <rect width="64" height="64" fill="url(#glow)" />
      <path
        transform={maskable ? MASKABLE_FIT : undefined}
        d={KICK_LINE}
        fill="none"
        stroke={MARK_INK}
        strokeWidth={KICK_LINE_WIDTH}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>,
    { width: size, height: size },
  );
}
