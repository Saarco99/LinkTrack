import "server-only";
import { getTranslations } from "next-intl/server";
import { env } from "@/lib/env";
import type { CopyRequest, CopyStart } from "@/server/services/listener-copies";
import { notPreparedResponse, unavailableResponse } from "@/server/services/listening-media";

/**
 * A download puts a name on it, so only this app's own pages may start one:
 * browsers always send Origin with POST (CSRF).
 */
export const isFromOurPages = (request: Request): boolean =>
  request.headers.get("origin") === new URL(env().APP_URL).origin;

/** The address of the file, or that there is none. `page` is where somebody goes back to. */
export function startAnswer(started: CopyStart, page: string): Response {
  if (started.ok) {
    return Response.json(
      { location: started.location },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
  return started.reason === "not_prepared"
    ? notPreparedResponse(page, { range: null })
    : unavailableResponse();
}

/** What a request for the file says itself. */
export async function fileRequest(request: Request): Promise<Omit<CopyRequest, "userId" | "id">> {
  const query = new URL(request.url).searchParams;
  const t = await getTranslations("listen.download");
  return {
    expires: query.get("expires"),
    signature: query.get("signature"),
    range: request.headers.get("range"),
    tagComment: t("tagComment"),
    headers: request.headers,
    signal: request.signal,
  };
}
