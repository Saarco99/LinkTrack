import { randomBytes } from "node:crypto";
import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createWorkspace } from "../../../tests/integration/fixtures";
import { browserHeaders, createListenFixture } from "../../../tests/integration/listening-fixtures";
import { GET } from "@/app/artist-picture/[pictureId]/route";
import { pictureLimits } from "@/server/domain/artist-picture";
import { getArtistPictureId } from "@/server/repositories/artist-picture";
import { artistPictureResponse, removeArtistPicture, uploadArtistPicture } from "./artist-picture";
import { loadListeningPage } from "./listening";

const uploadsDir = process.env.UPLOADS_DIR ?? "";

function bodyOf(...chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

/**
 * A lossy WebP whose frame header says 512×512, then filler. The server reads
 * the container and the frame size; it never decodes the pixels.
 */
function webpBytes(payload = 64, size = 512): Uint8Array {
  const frame = Buffer.alloc(10 + payload);
  frame.set([0x10, 0x02, 0x00, 0x9d, 0x01, 0x2a], 0);
  frame.writeUInt16LE(size, 6);
  frame.writeUInt16LE(size, 8);
  for (let index = 10; index < frame.length; index += 1) frame[index] = index % 251;
  const chunk = Buffer.concat([Buffer.from("VP8 "), Buffer.alloc(4), frame]);
  chunk.writeUInt32LE(frame.length, 4);
  const header = Buffer.from("RIFF\0\0\0\0WEBP", "latin1");
  header.writeUInt32LE(4 + chunk.length, 4);
  return Buffer.concat([header, chunk]);
}

/** A JPEG skeleton: JFIF, optional extra segments, a 512×512 frame and a scan. */
function jpegBytes(...extra: number[][]): Uint8Array {
  return new Uint8Array([
    ...[0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0],
    ...extra.flat(),
    ...[0xff, 0xc0, 0, 11, 8, 0x02, 0x00, 0x02, 0x00, 1, 1, 0x11, 0],
    ...[0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 0x12, 0x34, 0xff, 0xd9],
  ]);
}

/** An EXIF segment with a made-up GPS position in it. */
function exifSegment(): number[] {
  const payload = [...Buffer.from("Exif\0\0GPS 52.3676N 4.9041E", "latin1")];
  return [0xff, 0xe1, 0, payload.length + 2, ...payload];
}

async function filesOf(workspaceId: string): Promise<string[]> {
  try {
    return await readdir(path.join(uploadsDir, workspaceId));
  } catch {
    return [];
  }
}

function getRoute(pictureId: string): Promise<Response> {
  return GET(new Request(`http://localhost:3000/artist-picture/${pictureId}`), {
    params: Promise.resolve({ pictureId }),
  });
}

afterAll(async () => {
  await rm(uploadsDir, { recursive: true, force: true });
});

describe("uploadArtistPicture", () => {
  it("stores a WebP split across chunks and serves it with long cache headers", async () => {
    const workspaceId = await createWorkspace();
    const webp = webpBytes();
    const result = await uploadArtistPicture(
      workspaceId,
      bodyOf(webp.subarray(0, 5), webp.subarray(5, 30), webp.subarray(30)),
    );
    if (!result.ok) throw new Error(`upload failed: ${result.error}`);
    expect(result.pictureId).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(await getArtistPictureId(workspaceId)).toBe(result.pictureId);
    expect(await filesOf(workspaceId)).toHaveLength(1);

    const response = await getRoute(result.pictureId);
    expect(response.status).toBe(200);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-type": "image/webp",
      "content-length": String(webp.length),
      "cache-control": "private, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
      "cross-origin-resource-policy": "same-origin",
    });
    expect(Buffer.from(await response.arrayBuffer())).toEqual(Buffer.from(webp));
  });

  it("refuses files that are not WebP or JPEG, empty or too large", async () => {
    const workspaceId = await createWorkspace();
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1]);
    expect(await uploadArtistPicture(workspaceId, bodyOf(png))).toEqual({
      ok: false,
      error: "not_image",
    });
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    expect(await uploadArtistPicture(workspaceId, bodyOf(svg))).toEqual({
      ok: false,
      error: "not_image",
    });
    expect(await uploadArtistPicture(workspaceId, bodyOf())).toEqual({
      ok: false,
      error: "empty",
    });
    expect(await uploadArtistPicture(workspaceId, null)).toEqual({ ok: false, error: "empty" });
    const big = new Uint8Array(pictureLimits.maxBytes + 1);
    big.set(webpBytes(), 0);
    expect(await uploadArtistPicture(workspaceId, bodyOf(big))).toEqual({
      ok: false,
      error: "too_large",
    });

    // Nothing was kept, not even a partial file.
    expect(await filesOf(workspaceId)).toEqual([]);
    expect(await getArtistPictureId(workspaceId)).toBeNull();
  });

  it("drops EXIF data and appended bytes before storing", async () => {
    const workspaceId = await createWorkspace();
    const withGps = new Uint8Array([...jpegBytes(exifSegment()), ...Buffer.from("PK appended")]);
    const result = await uploadArtistPicture(workspaceId, bodyOf(withGps));
    if (!result.ok) throw new Error(`upload failed: ${result.error}`);
    const stored = Buffer.from(await (await getRoute(result.pictureId)).arrayBuffer());
    expect(stored).toEqual(Buffer.from(jpegBytes()));
    expect(stored.toString("latin1")).not.toMatch(/GPS|PK appended/);
  });

  it("refuses a picture that is not the editor's 512 px square", async () => {
    const workspaceId = await createWorkspace();
    expect(await uploadArtistPicture(workspaceId, bodyOf(webpBytes(64, 4096)))).toEqual({
      ok: false,
      error: "not_image",
    });
    // Right first bytes, but no image inside.
    const fake = Buffer.from("RIFF\x10\0\0\0WEBPnot a picture", "latin1");
    expect(await uploadArtistPicture(workspaceId, bodyOf(fake))).toEqual({
      ok: false,
      error: "not_image",
    });
    expect(await filesOf(workspaceId)).toEqual([]);
  });

  it("replaces the old picture with a new URL, then removes it", async () => {
    const workspaceId = await createWorkspace();
    const first = await uploadArtistPicture(workspaceId, bodyOf(webpBytes()));
    const second = await uploadArtistPicture(workspaceId, bodyOf(jpegBytes()));
    if (!first.ok || !second.ok) throw new Error("uploads failed");
    expect(second.pictureId).not.toBe(first.pictureId);
    expect(await filesOf(workspaceId)).toHaveLength(1);

    // The old URL is gone; the new one serves the JPEG.
    expect((await getRoute(first.pictureId)).status).toBe(404);
    const current = await getRoute(second.pictureId);
    expect(current.status).toBe(200);
    expect(current.headers.get("content-type")).toBe("image/jpeg");

    expect(await removeArtistPicture(workspaceId)).toBe(true);
    expect(await filesOf(workspaceId)).toEqual([]);
    expect(await getArtistPictureId(workspaceId)).toBeNull();
    const removed = await getRoute(second.pictureId);
    expect(removed.status).toBe(404);
    expect(removed.headers.get("cache-control")).toBe("no-store");
    expect(await removeArtistPicture(workspaceId)).toBe(false);
  });

  it("keeps each workspace's picture to itself", async () => {
    const workspaceA = await createWorkspace("A");
    const workspaceB = await createWorkspace("B");
    const pictureA = await uploadArtistPicture(workspaceA, bodyOf(webpBytes()));
    const pictureB = await uploadArtistPicture(workspaceB, bodyOf(jpegBytes()));
    if (!pictureA.ok || !pictureB.ok) throw new Error("uploads failed");

    expect(await removeArtistPicture(workspaceB)).toBe(true);
    expect(await getArtistPictureId(workspaceA)).toBe(pictureA.pictureId);
    expect((await getRoute(pictureA.pictureId)).status).toBe(200);
    expect(await filesOf(workspaceA)).toHaveLength(1);

    // A workspace that no longer exists cannot get a picture.
    const gone = "00000000-0000-4000-8000-000000000000";
    expect(await uploadArtistPicture(gone, bodyOf(webpBytes()))).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await filesOf(gone)).toEqual([]);
  });
});

describe("artistPictureResponse", () => {
  it("answers the same 404 for unknown, malformed and workspace ids", async () => {
    const workspaceId = await createWorkspace();
    const uploaded = await uploadArtistPicture(workspaceId, bodyOf(webpBytes()));
    if (!uploaded.ok) throw new Error("upload failed");
    for (const id of [
      randomBytes(16).toString("base64url"),
      "not-an-id",
      workspaceId,
      "..%2F..%2Fetc%2Fpasswd",
      "",
    ]) {
      const response = await artistPictureResponse(id);
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.text()).toBe("");
    }
  });
});

describe("listening page", () => {
  it("names the profile picture by its public id only", async () => {
    const fixture = await createListenFixture();
    const withoutPicture = await loadListeningPage(fixture.token, browserHeaders());
    expect(withoutPicture?.content.artistPictureId).toBeNull();
    expect(withoutPicture?.content.profileName).toBe("Nova Lights");

    const uploaded = await uploadArtistPicture(fixture.workspaceId, bodyOf(webpBytes()));
    if (!uploaded.ok) throw new Error("upload failed");
    const page = await loadListeningPage(fixture.token, browserHeaders());
    expect(page?.content.artistPictureId).toBe(uploaded.pictureId);
    // Nothing on the page points at the workspace or the stored file.
    const serialized = JSON.stringify(page);
    expect(serialized).not.toContain(fixture.workspaceId);
    expect(serialized).not.toContain(".webp");
  });
});
