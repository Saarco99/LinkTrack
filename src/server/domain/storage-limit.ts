const MB = 1024 * 1024;

/** The workspace's storage limit in bytes, or null when the instance sets none (0). */
export function storageLimitBytes(limitMb: number): number | null {
  return limitMb > 0 ? limitMb * MB : null;
}

export type UploadRoom =
  | { full: true }
  | {
      full: false;
      /** The most this one file may be. */
      maxBytes: number;
      /** True when the workspace's storage, not the per-file cap, sets maxBytes. */
      limitedByStorage: boolean;
    };

/**
 * How large the next file may be. A replaced file's bytes count as free,
 * since it is deleted once the new one is saved.
 */
export function uploadRoom(input: {
  limitBytes: number | null;
  usedBytes: number;
  replacingBytes: number;
  perFileMaxBytes: number;
}): UploadRoom {
  if (input.limitBytes === null) {
    return { full: false, maxBytes: input.perFileMaxBytes, limitedByStorage: false };
  }
  const free = input.limitBytes - Math.max(0, input.usedBytes - input.replacingBytes);
  if (free <= 0) return { full: true };
  return free < input.perFileMaxBytes
    ? { full: false, maxBytes: free, limitedByStorage: true }
    : { full: false, maxBytes: input.perFileMaxBytes, limitedByStorage: false };
}

/** Whether saving a file of this size keeps the workspace within its limit. */
export function fitsStorage(input: {
  limitBytes: number | null;
  usedBytes: number;
  replacingBytes: number;
  sizeBytes: number;
}): boolean {
  if (input.limitBytes === null) return true;
  return input.usedBytes - input.replacingBytes + input.sizeBytes <= input.limitBytes;
}
