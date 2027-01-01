import { env } from "@/lib/env";
import { findMember } from "@/server/auth/session";
import { pagePath } from "@/server/domain/artist-page/view";
import { getEditablePage } from "@/server/repositories/artist-page-editor";
import { CODE_FORMATS, pageCode } from "@/server/services/artist-page-code";
import { hasArtistPages } from "@/server/services/artist-page-editor";

const TYPES = { png: "image/png", svg: "image/svg+xml" } as const;

/** The QR code to the artist's own page under its address of now (?format=png or svg). */
export async function GET(request: Request) {
  const member = await findMember();
  if (!member) return new Response(null, { status: 401 });
  const { workspaceId } = member.membership;
  const page = (await hasArtistPages(workspaceId)) ? await getEditablePage(workspaceId) : null;
  const asked = new URL(request.url).searchParams.get("format");
  const format = CODE_FORMATS.find((one) => one === asked);
  if (!page || !format) return new Response(null, { status: 404 });
  const code = await pageCode(new URL(env().APP_URL).origin + pagePath(page.address), format);
  return new Response(new Uint8Array(code), {
    headers: {
      "Content-Type": TYPES[format],
      // An address has only letters, digits, dots, dashes and underscores.
      "Content-Disposition": `attachment; filename="linktrack-${page.address}.${format}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
