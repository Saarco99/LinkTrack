import { artistPictureResponse } from "@/server/services/artist-picture";

/**
 * An artist's profile picture, for the app and for listening pages. Served
 * from this origin so no third party sees a recipient's visit (CLAUDE.md §2).
 */
export async function GET(_request: Request, context: RouteContext<"/artist-picture/[pictureId]">) {
  const { pictureId } = await context.params;
  return artistPictureResponse(pictureId);
}
