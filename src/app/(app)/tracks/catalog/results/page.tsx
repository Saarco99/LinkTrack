import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { ListPager } from "@/components/list-pager";
import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import { buttonVariants } from "@/components/ui/button";
import { firstParam, listAddress } from "@/lib/list-address";
import { pageWindow } from "@/lib/pages";
import { requireMember } from "@/server/auth/session";
import { catalogTrackTotals, type CatalogPersonTrack } from "@/server/domain/catalog-results";
import { listCatalogPersonTracks } from "@/server/repositories/catalog-results";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("catalog.results");
  return { title: t("title") };
}

const PEOPLE_PAGE_SIZE = 50;

export default async function CatalogResultsPage({
  searchParams,
}: PageProps<"/tracks/catalog/results">) {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-col gap-2">
        <Link
          href="/tracks/catalog"
          className="tap-room text-sm text-muted-foreground hover:text-foreground"
        >
          ← {t("catalog.results.back")}
        </Link>
        <PageTitle tagline="catalog">{t("catalog.results.title")}</PageTitle>
      </div>
      <Suspense fallback={<PageLoading>{t("common.loading")}</PageLoading>}>
        <Results searchParams={searchParams} />
      </Suspense>
    </>
  );
}

/**
 * Per track: how many people played it, how far, downloads and answers; then
 * each person. Counted like listening pages: plays only from real playback.
 */
async function Results({
  searchParams,
}: Pick<PageProps<"/tracks/catalog/results">, "searchParams">) {
  const [params, { membership }] = await Promise.all([searchParams, requireMember()]);
  const [rows, t] = await Promise.all([
    listCatalogPersonTracks(membership.workspaceId),
    getTranslations("catalog.results"),
  ]);
  if (rows.length === 0) return <p className="text-muted-foreground">{t("empty")}</p>;
  const totals = catalogTrackTotals(rows);
  const people = new Map<string, { name: string; rows: CatalogPersonTrack[] }>();
  for (const row of rows) {
    const person = people.get(row.contactId) ?? { name: row.name, rows: [] };
    person.rows.push(row);
    people.set(row.contactId, person);
  }
  const byName = [...people].sort(([, a], [, b]) => a.name.localeCompare(b.name));
  const pages = pageWindow(byName.length, Number(firstParam(params.page) ?? 1), PEOPLE_PAGE_SIZE);
  const shown = byName.slice(pages.offset, pages.offset + PEOPLE_PAGE_SIZE);
  const heard = (row: CatalogPersonTrack) =>
    row.maxDepthPercent === 100
      ? t("heardToTheEnd")
      : row.maxDepthPercent > 0
        ? t("heard", { percent: row.maxDepthPercent })
        : t(row.plays > 0 ? "heardUnderQuarter" : "heardNothing");
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <a
        href="/api/catalog/export"
        className={buttonVariants({ variant: "outline", className: "self-start" })}
      >
        {t("export")}
      </a>
      <section aria-labelledby="catalog-tracks-heading" className="flex flex-col gap-3">
        <h2 id="catalog-tracks-heading" className="font-pixel text-xl">
          {t("tracksHeading")}
        </h2>
        <ul className="flex flex-col divide-y divide-border pixel-box border bg-card px-4">
          {totals.map((total) => (
            <li key={total.trackId} className="flex flex-col gap-1 py-3">
              <p className="font-medium break-words">{total.trackName}</p>
              <p className="text-sm text-muted-foreground">
                {[
                  t("listeners", { count: total.listeners }),
                  t("plays", { count: total.plays }),
                  total.averageDepthPercent === null
                    ? null
                    : total.averageDepthPercent === 0
                      ? t("heardUnderQuarter")
                      : t("depth", { percent: total.averageDepthPercent }),
                  t("downloads", { count: total.downloads }),
                ]
                  .filter((part) => part !== null)
                  .join(" · ")}
              </p>
              <p className="text-sm text-muted-foreground">{t("answers", total.answers)}</p>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="catalog-people-heading" className="flex flex-col gap-3">
        <h2 id="catalog-people-heading" className="font-pixel text-xl">
          {t("peopleHeading")}
        </h2>
        <ul className="flex flex-col divide-y divide-border pixel-box border bg-card px-4">
          {shown.map(([contactId, person]) => (
            <li key={contactId} className="flex flex-col gap-1 py-3">
              <Link href={`/contacts/${contactId}`} className="font-medium hover:underline">
                {person.name}
              </Link>
              <ul className="text-sm text-muted-foreground">
                {person.rows.map((row) => (
                  <li key={row.trackId}>
                    {t("personTrack", {
                      track: row.trackName,
                      plays: row.plays,
                      heard: heard(row),
                      downloads: row.downloads,
                    })}
                    {row.willPlay ? ` · ${t(`willPlay.${row.willPlay}`)}` : ""}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
        <ListPager
          window={pages}
          hrefFor={(page) =>
            `${listAddress("/tracks/catalog/results", { page })}#catalog-people-heading`
          }
        />
      </section>
    </div>
  );
}
