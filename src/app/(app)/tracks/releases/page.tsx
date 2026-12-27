import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { PageTitle } from "@/components/page-title";
import { EmptyState } from "@/components/pixel/empty-state";
import { PageLoading } from "@/components/pixel/page-loading";
import { buttonVariants } from "@/components/ui/button";
import { requireMember } from "@/server/auth/session";
import { listReleases } from "@/server/repositories/releases";

export default async function ReleasesPage({ searchParams }: PageProps<"/tracks/releases">) {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-col gap-2">
        <Link
          href="/tracks"
          className="tap-room text-sm text-muted-foreground hover:text-foreground"
        >
          ← {t("releases.backToTracks")}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <PageTitle tagline="releases">{t("releases.title")}</PageTitle>
          <Link href="/tracks/releases/new" className={buttonVariants()}>
            {t("releases.new")}
          </Link>
        </div>
      </div>
      <p className="max-w-prose text-muted-foreground">{t("releases.description")}</p>
      <Suspense fallback={<PageLoading>{t("common.loading")}</PageLoading>}>
        <ReleaseList searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function ReleaseList({ searchParams }: Pick<PageProps<"/tracks/releases">, "searchParams">) {
  const [{ archived }, { membership }, t] = await Promise.all([
    searchParams,
    requireMember(),
    getTranslations("releases"),
  ]);
  const showArchived = archived === "1";
  const releases = await listReleases(membership.workspaceId, { archived: showArchived });
  return (
    <section
      className="flex flex-col gap-4"
      aria-labelledby={showArchived ? "archived-heading" : undefined}
    >
      {showArchived ? (
        <h2 id="archived-heading" className="font-pixel text-xl">
          {t("archivedHeading")}
        </h2>
      ) : null}
      {releases.length === 0 ? (
        <EmptyState
          action={
            showArchived ? undefined : (
              <Link href="/tracks/releases/new" className={buttonVariants()}>
                {t("emptyAdd")}
              </Link>
            )
          }
        >
          {showArchived ? t("emptyArchived") : t("empty")}
        </EmptyState>
      ) : (
        <ul className="flex flex-col gap-3">
          {releases.map((release) => (
            <li
              key={release.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-1 pixel-box border bg-card p-4"
            >
              <Link
                href={`/tracks/releases/${release.id}`}
                className="min-w-0 flex-1 truncate text-base font-semibold hover:underline"
              >
                {release.title}
              </Link>
              <span className="text-sm text-muted-foreground">
                {t("trackCount", { count: release.tracks })}
              </span>
            </li>
          ))}
        </ul>
      )}
      <Link
        href={showArchived ? "/tracks/releases" : "/tracks/releases?archived=1"}
        className="tap-room self-start text-sm text-muted-foreground hover:text-foreground"
      >
        {showArchived ? t("showActive") : t("showArchived")}
      </Link>
    </section>
  );
}
