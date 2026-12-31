import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { findPoolListener } from "@/server/auth/session";
import { notPreparedResponse, unavailableResponse } from "@/server/services/listening-media";
import { sendPoolDownload, startPoolDownload } from "@/server/services/pool-downloads";

type Context = RouteContext<"/pool/tracks/[entryId]/download">;

/** The listener who asks, and the entry; null for everybody and everything else. */
async function whoAndWhat(context: Context) {
  const listener = await findPoolListener();
  const entryId = z.uuid().safeParse((await context.params).entryId);
  return listener && entryId.success ? { userId: listener.user.id, entryId: entryId.data } : null;
}

/**
 * Makes the listener's copy, counts the download and answers with the address
 * of the file. No server action: that would hold up the next tracks and likes
 * while the copy is made. A download puts a name on it, so only this app's own
 * pages may start one: browsers always send Origin with POST (CSRF).
 */
export async function POST(request: Request, context: Context) {
  if (request.headers.get("origin") !== new URL(env().APP_URL).origin) return unavailableResponse();
  const wanted = await whoAndWhat(context);
  if (!wanted) return unavailableResponse();
  const started = await startPoolDownload({ ...wanted, signal: request.signal });
  if (started.ok) {
    return Response.json(
      { location: started.location },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
  return started.reason === "not_prepared"
    ? notPreparedResponse(`/pool?track=${wanted.entryId}`, { range: null })
    : unavailableResponse();
}

/** The file, behind the address that POST gave this listener minutes ago. A resumed one never counts again. */
export async function GET(request: Request, context: Context) {
  const wanted = await whoAndWhat(context);
  if (!wanted) return unavailableResponse();
  const query = new URL(request.url).searchParams;
  const t = await getTranslations("listen.download");
  return sendPoolDownload({
    ...wanted,
    expires: query.get("expires"),
    signature: query.get("signature"),
    range: request.headers.get("range"),
    tagComment: t("tagComment"),
    headers: request.headers,
    signal: request.signal,
  });
}
