import { notFound } from "next/navigation";
import { z } from "zod";
import { pageResponse } from "@/app/artist-page/respond";
import { requireAdmin } from "@/server/auth/admin";
import { findPageForAdmin } from "@/server/services/artist-pages";

/** A page that was taken down, as it is now: the artist may have changed it since. */
export async function GET(
  _request: Request,
  context: RouteContext<"/admin/artist-pages/[workspaceId]">,
) {
  await requireAdmin();
  const workspaceId = z.uuid().safeParse((await context.params).workspaceId);
  const page = workspaceId.success ? await findPageForAdmin(workspaceId.data) : null;
  return page ? pageResponse(page) : notFound();
}
