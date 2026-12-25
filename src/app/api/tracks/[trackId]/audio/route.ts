import { z } from "zod";
import { env } from "@/lib/env";
import { findMember } from "@/server/auth/session";
import { getTrackStreamFile } from "@/server/repositories/track-audio";
import { wantsStreamCopy } from "@/server/domain/stream-copy";
import {
  audioResponse,
  streamResponse,
  uploadTrackAudio,
  type UploadError,
  type UploadResult,
} from "@/server/services/track-audio";

const trackIdSchema = z.uuid();

function answer(status: number, body?: Record<string, unknown>): Response {
  return Response.json(body ?? {}, { status, headers: { "Cache-Control": "no-store" } });
}

/** The file name travels percent-encoded in a header, since the body is the file. */
function fileNameFrom(request: Request): string | null {
  const raw = request.headers.get("x-file-name");
  if (raw === null) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/** Node's error for a request whose sender went away before the end. */
function wasCutOff(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ECONNRESET";
}

const UPLOAD_STATUS: Record<UploadError, number> = {
  not_found: 404,
  empty: 400,
  too_large: 413,
  storage_full: 413,
  too_long: 413,
  not_audio: 415,
  unsupported: 415,
  damaged: 415,
};

/**
 * Uploads a WAV, MP3, FLAC or AIFF for one of the artist's tracks, streamed straight to
 * storage. Only this app's own pages may call it: browsers always send Origin
 * with PUT, and another site's page never gets past it (CSRF).
 */
export async function PUT(request: Request, context: RouteContext<"/api/tracks/[trackId]/audio">) {
  if (request.headers.get("origin") !== new URL(env().APP_URL).origin) return answer(403);
  const member = await findMember();
  if (!member) return answer(401);
  const trackId = trackIdSchema.safeParse((await context.params).trackId);
  if (!trackId.success) return answer(404);

  let result: UploadResult;
  try {
    result = await uploadTrackAudio(member.membership.workspaceId, trackId.data, {
      fileName: fileNameFrom(request),
      body: request.body,
    });
  } catch (error) {
    // Cancelled, or the connection dropped. Nothing was kept and nobody is
    // left to answer, so it is no error for the log.
    if (wasCutOff(error)) return answer(400);
    throw error;
  }
  if (result.ok) return answer(201, { id: result.id });
  return answer(UPLOAD_STATUS[result.error], { error: result.error });
}

/**
 * The artist's own player. Recipients stream through their listening link
 * instead. Without `copy=1` it is the original, which the track page also
 * reads to draw the waveform, or the FLAC it is kept as.
 */
export async function GET(request: Request, context: RouteContext<"/api/tracks/[trackId]/audio">) {
  const member = await findMember();
  if (!member) return answer(401);
  const trackId = trackIdSchema.safeParse((await context.params).trackId);
  if (!trackId.success) return answer(404);
  const audio = await getTrackStreamFile(member.membership.workspaceId, trackId.data);
  if (!audio) return answer(404);
  const range = request.headers.get("range");
  const copyWanted = wantsStreamCopy(new URL(request.url).searchParams);
  return copyWanted || audio.originalRemovedAt !== null
    ? streamResponse(audio, range, copyWanted)
    : audioResponse(audio, range);
}
