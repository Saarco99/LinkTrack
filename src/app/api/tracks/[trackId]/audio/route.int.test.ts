import { rm } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { afterAll, expect, it, vi } from "vitest";
import { createTrack, createWorkspace } from "@tests/integration/fixtures";
import { createFakePacker } from "@tests/support/fake-packer";
import { quietWav } from "@tests/support/fake-marking";
import { db } from "@/server/db/client";
import { trackAudio } from "@/server/db/schema";
import { getTrackAudio } from "@/server/repositories/track-audio";
import { deleteUpload, packedKeyOf, uploadPath } from "@/server/storage/uploads";
import { uploadTrackAudio } from "@/server/services/track-audio";

const { findMember } = vi.hoisted(() => ({ findMember: vi.fn() }));
vi.mock("@/server/auth/session", () => ({ findMember }));
const { GET } = await import("./route");

afterAll(() => rm(process.env.UPLOADS_DIR ?? "", { recursive: true, force: true }));

it("gives the track page the upload, and the FLAC it is kept as once the upload is gone", async () => {
  const workspaceId = await createWorkspace();
  const trackId = await createTrack(workspaceId);
  await uploadTrackAudio(workspaceId, trackId, {
    fileName: "night.wav",
    body: new Blob([new Uint8Array(quietWav())]).stream(),
  });
  findMember.mockResolvedValue({ user: { id: "artist" }, membership: { workspaceId } });
  const type = async () => {
    const response = await GET(new Request(`http://localhost/api/tracks/${trackId}/audio`), {
      params: Promise.resolve({ trackId }),
    });
    await response.body?.cancel();
    return [response.status, response.headers.get("content-type")];
  };
  expect(await type()).toEqual([200, "audio/wav"]);

  const { storageKey } = (await getTrackAudio(workspaceId, trackId))!;
  const files = { input: uploadPath(storageKey), output: uploadPath(packedKeyOf(storageKey)!) };
  await createFakePacker().pack(files);
  await deleteUpload(storageKey);
  const now = new Date();
  await db()
    .update(trackAudio)
    .set({ packedAt: now, packedSizeBytes: 1, originalRemovedAt: now })
    .where(eq(trackAudio.trackId, trackId));
  expect(await type()).toEqual([200, "audio/flac"]);
});
