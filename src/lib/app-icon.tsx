import { ImageResponse } from "next/og";
import { KICK_BASELINE, KICK_PATH, MARK_ACCENT, MARK_INK, MARK_VIEWBOX } from "./brand-mark";

// The same mark as app/icon.svg, drawn as vectors at the requested size.
// Home-screen icons are full-bleed squares: iOS and Android round the corners
// themselves.
export function appIcon(size: number): ImageResponse {
  return new ImageResponse(
    <svg width={size} height={size} viewBox={MARK_VIEWBOX} xmlns="http://www.w3.org/2000/svg">
      <rect width="64" height="64" fill={MARK_ACCENT} />
      <path d={KICK_PATH} fill={MARK_INK} />
      <rect {...KICK_BASELINE} rx={KICK_BASELINE.height / 2} fill={MARK_INK} />
    </svg>,
    { width: size, height: size },
  );
}
