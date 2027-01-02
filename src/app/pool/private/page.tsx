import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { PageTitle } from "@/components/page-title";
import { NewCount } from "@/components/pool/inbox-badge";
import { buttonVariants } from "@/components/ui/button";
import { requirePrivatePools } from "@/server/auth/session";
import { myPrivatePools } from "@/server/services/private-pools";
import { RefreshOnReturn } from "../inbox/refresh-on-return";

/** The private pools somebody is in (ADR-0012), and the way to make one. */
export default async function PrivatePoolsPage({ searchParams }: PageProps<"/pool/private">) {
  const { user, membership } = await requirePrivatePools();
  const [t, pools, { left, closed }] = await Promise.all([
    getTranslations("pool.private"),
    myPrivatePools(user.id),
    searchParams,
  ]);
  const ended = left === "1" ? "left" : closed === "1" ? "closed" : null;
  return (
    <>
      <RefreshOnReturn />
      <PageTitle tagline="privatePools">{t("title")}</PageTitle>
      {ended ? (
        <p role="status" className="max-w-xl text-success">
          {t(ended)}
        </p>
      ) : null}
      <p className="max-w-xl text-sm text-muted-foreground">{t("intro")}</p>
      {/* A pool belongs to a workspace, which somebody who only listens has not. */}
      {membership ? (
        <Link href="/pool/private/new" className={buttonVariants({ className: "self-start" })}>
          {t("new")}
        </Link>
      ) : null}
      {pools.length === 0 ? (
        <p className="max-w-xl">{t(membership ? "noneArtist" : "noneListener")}</p>
      ) : (
        <ul aria-label={t("yours")} className="flex max-w-xl flex-col divide-y border-y">
          {pools.map(({ id, name, role, people, tracks, newTracks }) => (
            <li key={id} className="relative flex flex-col gap-1 py-4">
              <h2 className="text-lg font-medium wrap-anywhere">
                <Link
                  href={`/pool/private/${id}`}
                  className="after:absolute after:inset-0 hover:text-primary-ink focus-visible:outline-none focus-visible:after:ring-3 focus-visible:after:ring-ring/50"
                >
                  <bdi>{name}</bdi>
                </Link>{" "}
                <NewCount value={newTracks} />
              </h2>
              <p className="text-sm text-muted-foreground">
                {t("inside", { people, tracks })}
                {role === "member" ? null : ` · ${t(`roles.${role}`)}`}
              </p>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
