import { notFound } from "next/navigation";
import { z } from "zod";
import { requireAdmin } from "@/server/auth/admin";
import { takenDownPicture } from "@/server/services/artist-pages";

/** A picture on a page that was taken down. Visitors do not get it any more. */
export async function GET(
  _request: Request,
  context: RouteContext<"/admin/artist-pages/[workspaceId]/picture/[partId]">,
) {
  await requireAdmin();
  const { workspaceId, partId } = await context.params;
  if (!z.uuid().safeParse(workspaceId).success) notFound();
  return takenDownPicture(workspaceId, partId);
}
