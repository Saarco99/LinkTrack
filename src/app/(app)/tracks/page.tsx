import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { requireMember } from "@/server/auth/session";
import { listTracks } from "@/server/repositories/tracks";

export default async function TracksPage({ searchParams }: PageProps<"/tracks">) {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">{t("tracks.title")}</h1>
        <Link href="/tracks/new" className={buttonVariants()}>
          {t("tracks.new")}
        </Link>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">{t("common.loading")}</p>}>
        <TrackList searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function TrackList({ searchParams }: Pick<PageProps<"/tracks">, "searchParams">) {
  const [{ archived }, { membership }, t, format] = await Promise.all([
    searchParams,
    requireMember(),
    getTranslations("tracks"),
    getFormatter(),
  ]);
  const showArchived = archived === "1";
  const tracks = await listTracks(membership.workspaceId, { archived: showArchived });

  return (
    <section
      className="flex flex-col gap-4"
      aria-labelledby={showArchived ? "archived-heading" : undefined}
    >
      {showArchived ? (
        <h2 id="archived-heading" className="text-lg font-medium">
          {t("archivedHeading")}
        </h2>
      ) : null}
      {tracks.length === 0 ? (
        <p className="text-muted-foreground">{showArchived ? t("emptyArchived") : t("empty")}</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-start text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2 text-start font-medium">
                  {t("columns.title")}
                </th>
                <th scope="col" className="px-4 py-2 text-start font-medium">
                  {t("columns.status")}
                </th>
                <th scope="col" className="px-4 py-2 text-start font-medium">
                  {t("columns.releaseDate")}
                </th>
                <th scope="col" className="px-4 py-2 text-start font-medium">
                  {t("columns.links")}
                </th>
              </tr>
            </thead>
            <tbody>
              {tracks.map((track) => (
                <tr key={track.id} className="border-t border-border">
                  <td className="px-4 py-2">
                    <Link href={`/tracks/${track.id}`} className="font-medium hover:underline">
                      {track.title}
                    </Link>
                    {track.version ? (
                      <span className="text-muted-foreground"> · {track.version}</span>
                    ) : null}
                  </td>
                  <td className="px-4 py-2">
                    <Badge variant={track.status === "unreleased" ? "default" : "secondary"}>
                      {t(`status.${track.status}`)}
                    </Badge>
                  </td>
                  <td className="px-4 py-2">
                    {track.releaseDate
                      ? format.dateTime(new Date(`${track.releaseDate}T00:00:00Z`), {
                          dateStyle: "medium",
                          timeZone: "UTC",
                        })
                      : "—"}
                  </td>
                  <td className="px-4 py-2">{t("linkCount", { count: track.assetCount })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Link
        href={showArchived ? "/tracks" : "/tracks?archived=1"}
        className="self-start text-sm text-muted-foreground hover:text-foreground"
      >
        {showArchived ? t("showActive") : t("showArchived")}
      </Link>
    </section>
  );
}
