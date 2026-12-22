import { catalogUrlOfListenToken } from "@/server/services/catalog-page";
import { unavailableResponse } from "@/server/services/listening-media";

/**
 * "Hear more of my music" on a listening page. A GET makes the person's
 * catalog address the first time, like the first email that carries it.
 */
export async function GET(_request: Request, context: RouteContext<"/l/[token]/catalog">) {
  const { token } = await context.params;
  const url = await catalogUrlOfListenToken(token);
  if (url === null) return unavailableResponse();
  return new Response(null, {
    status: 303,
    headers: { Location: url, "Cache-Control": "no-store" },
  });
}
