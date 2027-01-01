import { findMember } from "@/server/auth/session";
import { askAboutAddress, hasArtistPages } from "@/server/services/artist-page-editor";

/** Whether the artist may have the address they are typing (?name=). Changes nothing. */
export async function GET(request: Request) {
  const member = await findMember();
  if (!member) return Response.json({}, { status: 401 });
  const { workspaceId } = member.membership;
  if (!(await hasArtistPages(workspaceId))) return Response.json({}, { status: 404 });
  const typed = new URL(request.url).searchParams.get("name") ?? "";
  const answer = await askAboutAddress(workspaceId, typed.slice(0, 200));
  return Response.json({ answer }, { headers: { "Cache-Control": "no-store" } });
}
