import { getTranslations } from "next-intl/server";
import { findMember } from "@/server/auth/session";
import { catalogCsv } from "@/server/domain/catalog-results";
import { listCatalogPersonTracks } from "@/server/repositories/catalog-results";

/** The catalog results, one row per person and track. */
export async function GET() {
  const member = await findMember();
  if (!member) {
    return new Response(null, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  const [rows, t] = await Promise.all([
    listCatalogPersonTracks(member.membership.workspaceId),
    getTranslations("catalog.results"),
  ]);
  const csv = catalogCsv(rows, {
    headers: [
      t("csv.person"),
      t("csv.track"),
      t("csv.plays"),
      t("csv.depth"),
      t("csv.downloads"),
      t("csv.willPlay"),
    ],
    willPlay: (answer) => t(`willPlay.${answer}`),
  });
  return new Response(csv, {
    headers: {
      "Cache-Control": "no-store",
      "Content-Disposition": `attachment; filename="catalog-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Content-Type": "text/csv; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
