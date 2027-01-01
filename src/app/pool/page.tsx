import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import { env } from "@/lib/env";
import { requireListener } from "@/server/auth/session";
import { GENRES } from "@/server/domain/genres";
import { FIRST_ORDER, POOL_ORDERS } from "@/server/domain/pool";
import { fitOf } from "@/server/domain/pool-fit";
import { ListenerForm } from "./listener-form";
import { PoolFeed, type PoolView } from "./pool-feed";

const viewSchema = z.object({
  genre: z.enum(GENRES).nullable().catch(null),
  bpm: z.string().catch(""),
  key: z.string().catch(""),
  order: z.enum(POOL_ORDERS).catch(FIRST_ORDER),
  track: z.uuid().nullable().catch(null),
});

/** One track is looked for in the whole pool, and has no place in front of a Top 10. */
function viewOf(query: unknown): PoolView {
  const { bpm, key, ...rest } = viewSchema.parse(query);
  const view = { ...rest, fit: fitOf({ bpm, key }) };
  if (!view.track) return view;
  return {
    ...view,
    genre: null,
    fit: null,
    order: view.order === "top" ? FIRST_ORDER : view.order,
  };
}

export default async function PoolPage({ searchParams }: PageProps<"/pool">) {
  const t = await getTranslations("common");
  return (
    <Suspense fallback={<PageLoading>{t("loading")}</PageLoading>}>
      <Pool searchParams={searchParams} />
    </Suspense>
  );
}

async function Pool({ searchParams }: Pick<PageProps<"/pool">, "searchParams">) {
  const [{ user, profile, open, inPrivatePools, blocked }, t, query] = await Promise.all([
    requireListener(),
    getTranslations("pool"),
    searchParams,
  ]);
  // The first visit, by whichever way the account was made.
  if (!profile && blocked === null) {
    return (
      <>
        <PageTitle tagline="poolWelcome">{t("welcome.title")}</PageTitle>
        <p className="max-w-xl text-sm text-muted-foreground">{t("welcome.text")}</p>
        <ListenerForm
          initial={{ publicName: user.name, role: "", genres: [] }}
          submit={t("welcome.submit")}
        />
      </>
    );
  }
  if (open && profile) {
    return (
      <>
        <h1 className="sr-only">{t("title")}</h1>
        <PoolFeed view={viewOf(query)} userId={user.id} listenerName={profile.publicName} />
      </>
    );
  }
  // The pool for everybody is not there for them, and the private ones are.
  if (inPrivatePools) redirect("/pool/private");
  return (
    <>
      <PageTitle tagline="pool">{t("title")}</PageTitle>
      {blocked !== null ? (
        <div className="flex max-w-xl flex-col gap-3">
          <p>{t("blocked.text")}</p>
          {profile ? <p>{t("blocked.settings")}</p> : null}
          <p className="wrap-anywhere">{t("blocked.why", { reason: blocked })}</p>
          {env().SUPPORT_EMAIL ? (
            <p className="text-sm text-muted-foreground">
              {t("blocked.contact", { email: env().SUPPORT_EMAIL ?? "" })}
            </p>
          ) : null}
        </div>
      ) : (
        <p className="max-w-xl text-muted-foreground">{t("closed")}</p>
      )}
    </>
  );
}
