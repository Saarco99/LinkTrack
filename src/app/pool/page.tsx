import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import { requireListener } from "@/server/auth/session";
import { GENRES } from "@/server/domain/genres";
import { POOL_ORDERS } from "@/server/domain/pool";
import { ListenerForm } from "./listener-form";
import { PoolTracks } from "./pool-tracks";

const viewSchema = z.object({
  genre: z.enum(GENRES).nullable().catch(null),
  order: z.enum(POOL_ORDERS).catch("new"),
  page: z.coerce.number().int().min(1).max(500).catch(1),
});

export default async function PoolPage({ searchParams }: PageProps<"/pool">) {
  const t = await getTranslations("common");
  return (
    <Suspense fallback={<PageLoading>{t("loading")}</PageLoading>}>
      <Pool searchParams={searchParams} />
    </Suspense>
  );
}

async function Pool({ searchParams }: Pick<PageProps<"/pool">, "searchParams">) {
  const [{ user, profile, open }, t, query] = await Promise.all([
    requireListener(),
    getTranslations("pool"),
    searchParams,
  ]);
  // The first visit, by whichever way the account was made.
  if (!profile) {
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
  return (
    <>
      <PageTitle tagline="pool">{t("title")}</PageTitle>
      {open ? (
        <PoolTracks view={viewSchema.parse(query)} />
      ) : (
        <p className="max-w-xl text-muted-foreground">{t("closed")}</p>
      )}
    </>
  );
}
