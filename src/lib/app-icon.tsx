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
// Home-screen icons are full-bleed squares: iOS and Android round the corners
// themselves.
export function appIcon(size: number): ImageResponse {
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
