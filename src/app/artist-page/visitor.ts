import { clientIpFrom } from "@/lib/client-ip";
import { env } from "@/lib/env";
import { findMember } from "@/server/auth/session";
import type { PageVisitor } from "@/server/services/artist-page-visits";

/** Only the page itself counts its visitors. Browsers from before 2023 say only where they come from. */
function isFromOurPage(headers: Headers): boolean {
  const site = headers.get("sec-fetch-site");
  if (site !== null) return site === "same-origin";
  return headers.get("origin") === new URL(env().APP_URL).origin;
}

/** Who a page speaks for (src/components/artist-page/document.ts), or null when something else asks. */
export async function pageVisitor(request: Request, address: string): Promise<PageVisitor | null> {
  if (!isFromOurPage(request.headers)) return null;
  const member = await findMember();
  return {
    address,
    ip: clientIpFrom(request.headers),
    userAgent: request.headers.get("user-agent"),
    ownWorkspaceId: member?.membership.workspaceId ?? null,
  };
}

/** Always the same, whatever there is at the address. The proxy has limited how often one may ask. */
export const nothingToSay = (): Response =>
  new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
