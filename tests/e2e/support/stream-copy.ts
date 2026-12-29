import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { E2E_UPLOADS_DIR } from "../config";
import { query } from "./campaign-message";

/**
 * What the worker does once LAME has made the copy (the suite runs no worker):
 * the file next to the upload, and its key on the row.
 */
export async function storeStreamCopy(
  workspaceId: string,
  trackId: string,
  copy: Buffer,
  ask: (text: string, values: unknown[]) => Promise<unknown> = query,
) {
  const key = `${workspaceId}/${randomUUID()}.mp3`;
  await mkdir(path.join(E2E_UPLOADS_DIR, workspaceId), { recursive: true });
  await writeFile(path.join(E2E_UPLOADS_DIR, key), copy);
  await ask("update track_audio set stream_key = $1, stream_size_bytes = $2 where track_id = $3", [
    key,
    copy.length,
    trackId,
  ]);
}
