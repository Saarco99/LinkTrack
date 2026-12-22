import type { NextRequest } from "next/server";
import { getTranslations } from "next-intl/server";
import { streamCatalogDownloadFile } from "@/server/services/catalog-page";
import { TRACK_PARAM } from "@/server/services/listening";

/** The download itself, behind the signed grant /download issued minutes ago. */
export async function GET(request: NextRequest, context: RouteContext<"/c/[token]/download/file">) {
  const { token } = await context.params;
  const query = request.nextUrl.searchParams;
  const t = await getTranslations("listen.download");
  return streamCatalogDownloadFile({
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
