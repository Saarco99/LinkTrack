import { artistBackdropResponse } from "@/server/services/listening-look";

/**
 * An artist's background picture, for their listening pages. Served from this
 * origin so no third party sees a recipient's visit (CLAUDE.md §2).
 */
export async function GET(
  _request: Request,
  context: RouteContext<"/artist-background/[pictureId]">,
) {
  const { pictureId } = await context.params;
  return artistBackdropResponse(pictureId);
}
