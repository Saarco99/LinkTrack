import { ImageResponse } from "next/og";

// The same mark as app/icon.svg (four orange-on-dark level bars), drawn on a
// 32-unit grid. Home-screen icons are full-bleed squares: iOS and Android
// round the corners themselves.
const BARS = [
  { x: 7, y: 13, height: 6 },
  { x: 12, y: 8, height: 16 },
  { x: 17, y: 11, height: 10 },
  { x: 22, y: 6, height: 20 },
] as const;
const BAR_WIDTH = 3;
const ACCENT = "#f2711c";
const INK = "#1c0f05";

export function appIcon(size: number): ImageResponse {
  const unit = size / 32;
  return new ImageResponse(
    <div
      style={{
        display: "flex",
        position: "relative",
        width: "100%",
        height: "100%",
        background: ACCENT,
      }}
    >
      {BARS.map((bar) => (
        <div
          key={bar.x}
          style={{
            position: "absolute",
            left: bar.x * unit,
            top: bar.y * unit,
            width: BAR_WIDTH * unit,
            height: bar.height * unit,
            borderRadius: (BAR_WIDTH / 2) * unit,
            background: INK,
          }}
        />
      ))}
    </div>,
    { width: size, height: size },
  );
}
