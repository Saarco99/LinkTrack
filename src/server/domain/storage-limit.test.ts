import { describe, expect, it } from "vitest";
import { fitsStorage, storageLimitBytes, uploadRoom } from "./storage-limit";

const MB = 1024 * 1024;
const GB = 1024 * MB;

describe("storageLimitBytes", () => {
  it("turns megabytes into bytes, and 0 into no limit", () => {
    expect(storageLimitBytes(1024)).toBe(GB);
    expect(storageLimitBytes(0)).toBeNull();
  });
});

describe("uploadRoom", () => {
  const perFileMaxBytes = 300 * MB;

  it("allows the per-file cap when there is plenty of room", () => {
    expect(
      uploadRoom({ limitBytes: GB, usedBytes: 100 * MB, replacingBytes: 0, perFileMaxBytes }),
    ).toEqual({ full: false, maxBytes: perFileMaxBytes, limitedByStorage: false });
  });

  it("allows only what is left when that is less than the per-file cap", () => {
    expect(
      uploadRoom({ limitBytes: GB, usedBytes: 900 * MB, replacingBytes: 0, perFileMaxBytes }),
    ).toEqual({ full: false, maxBytes: 124 * MB, limitedByStorage: true });
  });

  it("counts the file being replaced as free", () => {
    expect(
      uploadRoom({ limitBytes: GB, usedBytes: GB, replacingBytes: 200 * MB, perFileMaxBytes }),
    ).toEqual({ full: false, maxBytes: 200 * MB, limitedByStorage: true });
  });

  it("is full at or over the limit", () => {
    expect(
      uploadRoom({ limitBytes: GB, usedBytes: GB, replacingBytes: 0, perFileMaxBytes }),
    ).toEqual({ full: true });
    expect(
      uploadRoom({ limitBytes: GB, usedBytes: GB + MB, replacingBytes: 0, perFileMaxBytes }),
    ).toEqual({ full: true });
  });

  it("has no storage cap when the instance sets none", () => {
    expect(
      uploadRoom({ limitBytes: null, usedBytes: 50 * GB, replacingBytes: 0, perFileMaxBytes }),
    ).toEqual({ full: false, maxBytes: perFileMaxBytes, limitedByStorage: false });
  });
});

describe("fitsStorage", () => {
  it("fits up to the limit exactly, and not a byte over", () => {
    expect(
      fitsStorage({ limitBytes: GB, usedBytes: GB - MB, replacingBytes: 0, sizeBytes: MB }),
    ).toBe(true);
    expect(
      fitsStorage({ limitBytes: GB, usedBytes: GB - MB, replacingBytes: 0, sizeBytes: MB + 1 }),
    ).toBe(false);
  });

  it("frees the replaced file's bytes, and always fits without a limit", () => {
    expect(
      fitsStorage({ limitBytes: GB, usedBytes: GB, replacingBytes: 10 * MB, sizeBytes: 10 * MB }),
    ).toBe(true);
    expect(
      fitsStorage({ limitBytes: null, usedBytes: 9 * GB, replacingBytes: 0, sizeBytes: GB }),
    ).toBe(true);
  });
});
