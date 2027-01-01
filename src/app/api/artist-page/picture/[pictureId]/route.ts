import { findMember } from "@/server/auth/session";
import { hasArtistPages, ownPartPicture } from "@/server/services/artist-page-editor";

/** The picture of a link for its artist, who edits the page while it is off for everybody else. */
export async function GET(
  _request: Request,
  context: RouteContext<"/api/artist-page/picture/[pictureId]">,
) {
  const member = await findMember();
  if (!member) return new Response(null, { status: 401 });
  const { workspaceId } = member.membership;
  if (!(await hasArtistPages(workspaceId))) return new Response(null, { status: 404 });
  const { pictureId } = await context.params;
  return ownPartPicture(workspaceId, pictureId);
}
