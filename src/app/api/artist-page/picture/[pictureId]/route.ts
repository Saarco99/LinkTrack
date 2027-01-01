import { findMember } from "@/server/auth/session";
import { ownPartPicture } from "@/server/services/artist-page-editor";

/** The picture of a link for its artist, who edits the page while it is off for everybody else. */
export async function GET(
  _request: Request,
  context: RouteContext<"/api/artist-page/picture/[pictureId]">,
) {
  const member = await findMember();
  if (!member) return new Response(null, { status: 401 });
  const { pictureId } = await context.params;
  return ownPartPicture(member.membership.workspaceId, pictureId);
}
