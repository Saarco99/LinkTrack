import { describe, expect, it } from "vitest";
import {
  fitLogo,
  isLogoSize,
  logoLimits,
  logoTone,
  visibleArea,
  type Pixels,
} from "./listening-logo";

type Rgba = readonly [number, number, number, number];
const CLEAR: Rgba = [0, 0, 0, 0];
const WHITE: Rgba = [255, 255, 255, 255];
const BLACK: Rgba = [0, 0, 0, 255];
const ORANGE: Rgba = [230, 110, 20, 255];

const picture = (width: number, height: number, at: (x: number, y: number) => Rgba): Pixels => ({
  width,
  height,
  data: Array.from({ length: width * height }, (_, index) =>
    at(index % width, Math.floor(index / width)),
  ).flat(),
});

describe("fitLogo", () => {
  it("keeps wide, tall and square logos in their own shape", () => {
    expect(fitLogo({ width: 4000, height: 500 })).toEqual({ width: 960, height: 120 });
    expect(fitLogo({ width: 500, height: 2000 })).toEqual({ width: 72, height: 288 });
    expect(fitLogo({ width: 1000, height: 1000 })).toEqual({ width: 288, height: 288 });
  });

  it("never enlarges one", () => {
    expect(fitLogo({ width: 120, height: 40 })).toEqual({ width: 120, height: 40 });
    expect(fitLogo({ width: 120, height: 40 }, 0.5)).toEqual({ width: 60, height: 20 });
  });
});

describe("isLogoSize", () => {
  it("accepts what the browser makes and nothing larger or tiny", () => {
    expect(isLogoSize({ width: logoLimits.maxWidth, height: logoLimits.maxHeight })).toBe(true);
    expect(isLogoSize({ width: logoLimits.maxWidth + 1, height: 40 })).toBe(false);
    expect(isLogoSize({ width: 40, height: logoLimits.maxHeight + 1 })).toBe(false);
    expect(isLogoSize({ width: 200, height: 3 })).toBe(false);
  });
});

describe("visibleArea", () => {
  it("cuts off the empty edge around a logo", () => {
    const logo = picture(10, 8, (x, y) => (x >= 3 && x <= 6 && y >= 2 && y <= 4 ? WHITE : CLEAR));
    expect(visibleArea(logo)).toEqual({ x: 3, y: 2, width: 4, height: 3 });
  });

  it("finds nothing in an empty picture", () => {
    expect(visibleArea(picture(5, 5, () => CLEAR))).toBeNull();
  });
});

describe("logoTone", () => {
  const striped = (color: Rgba) => picture(10, 10, (x) => (x % 2 === 0 ? color : CLEAR));

  it("knows which page a see-through logo vanishes on", () => {
    expect(logoTone(striped(WHITE))).toBe("light");
    expect(logoTone(striped(BLACK))).toBe("dark");
    expect(logoTone(striped(ORANGE))).toBe("any");
  });

  it("protects the white words of a logo that is mostly a colour", () => {
    const logo = picture(10, 10, (x, y) => (x === 9 ? CLEAR : y < 4 ? WHITE : ORANGE));
    expect(logoTone(logo)).toBe("light");
  });

  it("leaves a logo with its own background alone", () => {
    expect(logoTone(picture(10, 10, (x) => (x < 2 ? BLACK : WHITE)))).toBe("any");
    expect(logoTone(picture(4, 4, () => CLEAR))).toBe("any");
  });
});
