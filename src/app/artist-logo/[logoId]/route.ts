import { artistLogoResponse } from "@/server/services/listening-look";

/**
 * An artist's logo, for their listening pages. Served from this origin so no
 * third party sees a recipient's visit (CLAUDE.md §2).
 */
export async function GET(_request: Request, context: RouteContext<"/artist-logo/[logoId]">) {
  const { logoId } = await context.params;
  return artistLogoResponse(logoId);
}
