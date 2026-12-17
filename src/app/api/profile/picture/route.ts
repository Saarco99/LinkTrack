import { env } from "@/lib/env";
import { findMember } from "@/server/auth/session";
import { uploadArtistPicture } from "@/server/services/artist-picture";

function answer(status: number, body?: Record<string, unknown>): Response {
  return Response.json(body ?? {}, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * Uploads the artist's profile picture, already cropped and re-encoded by the
 * browser. Only this app's own pages may call it: browsers always send Origin
 * with PUT, and another site's page never gets past it (CSRF).
 */
export async function PUT(request: Request) {
  if (request.headers.get("origin") !== new URL(env().APP_URL).origin) return answer(403);
  const member = await findMember();
  if (!member) return answer(401);

  const result = await uploadArtistPicture(member.membership.workspaceId, request.body);
  if (result.ok) return answer(201, { pictureId: result.pictureId });
  const status = { not_found: 404, empty: 400, too_large: 413, not_image: 415 }[result.error];
  return answer(status, { error: result.error });
}
