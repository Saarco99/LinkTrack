import { describe, expect, it } from "vitest";
import {
  downloadAccess,
  DOWNLOADS_A_DAY,
  downloadState,
  POOL_DOWNLOADS,
  poolDownloadsSchema,
  PRIVATE_DOWNLOADS,
  privateDownloadsSchema,
} from "./pool-download";
import { PROMISE_VERSION } from "./pool-full-track";
import { questionSchema } from "./pool-message";

describe("downloadState", () => {
  const facts = { downloads: "ask", own: false, blocked: false, question: null } as const;

  it("asks the artist first, until the answer is yes", () => {
    expect(downloadState(facts)).toBe("ask");
    expect(downloadState({ ...facts, question: { allowed: false } })).toBe("asked");
    expect(downloadState({ ...facts, question: { allowed: true } })).toBe("open");
  });
  it("is open to everybody when the artist says so", () => {
    expect(downloadState({ ...facts, downloads: "everybody" })).toBe("open");
    const waits = { allowed: false };
    expect(downloadState({ ...facts, downloads: "everybody", question: waits })).toBe("open");
  });
  it("ends a yes when nobody may download any more", () =>
    expect(
      downloadState({ ...facts, downloads: "nobody", question: { allowed: true } }),
    ).toBeNull());
  it.each(POOL_DOWNLOADS)("offers nothing on an own track or after a block: %s", (downloads) => {
    const question = { allowed: true };
    expect(downloadState({ downloads, own: true, blocked: false, question })).toBeNull();
    expect(downloadState({ downloads, own: false, blocked: true, question })).toBeNull();
  });
});

describe("downloadAccess", () => {
  const now = new Date("2026-12-31T15:00:00Z");
  const regular = {
    signedUpAt: new Date("2026-12-01T00:00:00Z"),
    promiseVersion: PROMISE_VERSION,
    downloadsToday: 0,
  };

  it("waits for the first day and the promise, as full tracks do", () => {
    const signedUpAt = new Date("2026-12-31T10:00:00Z");
    expect(downloadAccess({ ...regular, signedUpAt }, now)).toEqual({
      state: "new_account",
      until: new Date("2027-01-01T10:00:00Z"),
    });
    expect(downloadAccess({ ...regular, promiseVersion: null }, now).state).toBe("promise");
  });
  it("ends for the day after the last one", () => {
    const after = (downloadsToday: number) => downloadAccess({ ...regular, downloadsToday }, now);
    expect(after(DOWNLOADS_A_DAY - 1)).toEqual({ state: "open" });
    expect(after(DOWNLOADS_A_DAY)).toEqual({
      state: "used_up",
      until: new Date("2027-01-01T00:00:00Z"),
    });
  });
});

it("takes one of the answers and one of the files", () => {
  const choice = { downloads: "everybody", downloadFile: "upload" };
  expect(poolDownloadsSchema.parse(choice)).toEqual(choice);
  expect(poolDownloadsSchema.safeParse({ ...choice, downloads: "friends" }).success).toBe(false);
  expect(poolDownloadsSchema.safeParse({ downloads: "ask" }).success).toBe(false);
});

it("takes a question without words, and none that is too long", () => {
  expect(questionSchema.parse("  \n ")).toBe("");
  expect(questionSchema.parse(" For my show ")).toBe("For my show");
  expect(questionSchema.safeParse("a".repeat(501)).success).toBe(false);
});

it("reads the choice for a private pool, and takes nothing else for one", () => {
  expect(PRIVATE_DOWNLOADS.map((choice) => privateDownloadsSchema.parse(choice))).toEqual([
    null,
    "mp3",
    "upload",
  ]);
  for (const wrong of ["", "everybody", null, undefined]) {
    expect(privateDownloadsSchema.safeParse(wrong).success).toBe(false);
  }
});
