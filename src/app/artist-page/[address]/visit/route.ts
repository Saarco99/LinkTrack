import { clientIpFrom } from "@/lib/client-ip";
import { env } from "@/lib/env";
import { findMember } from "@/server/auth/session";
import { countPageVisit } from "@/server/services/artist-page-visits";

/** Only the page itself counts its visitors. Browsers from before 2023 say only where they come from. */
function isFromOurPage(headers: Headers): boolean {
  const site = headers.get("sec-fetch-site");
  if (site !== null) return site === "same-origin";
  return headers.get("origin") === new URL(env().APP_URL).origin;
}

/**
 * Somebody looked at a page (src/components/artist-page/document.ts). Always
 * the same empty answer, whatever there is at the address. The proxy has
 * limited how often one address on the internet may ask.
 */
export async function POST(
  request: Request,
  context: RouteContext<"/artist-page/[address]/visit">,
) {
  if (isFromOurPage(request.headers)) {
    const [{ address }, member] = await Promise.all([context.params, findMember()]);
    await countPageVisit({
      address,
      ip: clientIpFrom(request.headers),
      userAgent: request.headers.get("user-agent"),
      ownWorkspaceId: member?.membership.workspaceId ?? null,
    });
  }
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
