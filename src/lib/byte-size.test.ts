import { describe, expect, it } from "vitest";
import { byteSizeLabel } from "./byte-size";

describe("byteSizeLabel", () => {
  it("reads sizes the way an artist would", () => {
    expect(byteSizeLabel(0)).toBe("0 MB");
    expect(byteSizeLabel(10)).toBe("1 MB");
    expect(byteSizeLabel(250 * 1024 * 1024)).toBe("250 MB");
    expect(byteSizeLabel(1024 ** 3)).toBe("1 GB");
    expect(byteSizeLabel(1.55 * 1024 ** 3)).toBe("1.6 GB");
    expect(byteSizeLabel(2 * 1024 ** 4)).toBe("2 TB");
  });
});
