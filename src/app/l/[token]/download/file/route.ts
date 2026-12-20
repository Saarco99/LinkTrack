import type { NextRequest } from "next/server";
import { getTranslations } from "next-intl/server";
import { TRACK_PARAM } from "@/server/services/listening";
import { streamDownloadFile } from "@/server/services/listening-media";

/**
 * The download itself, behind the signed grant /download issued minutes ago.
 * Resumed and partial requests land here, so they never count again.
 */
export async function GET(request: NextRequest, context: RouteContext<"/l/[token]/download/file">) {
  const { token } = await context.params;
  const query = request.nextUrl.searchParams;
  const t = await getTranslations("listen.download");
  return streamDownloadFile({
    token,
    track: query.get(TRACK_PARAM),
    expires: query.get("expires"),
    signature: query.get("signature"),
    range: request.headers.get("range"),
    tagComment: t("tagComment"),
    headers: request.headers,
    signal: request.signal,
  });
}
