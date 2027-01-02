import { getTranslations } from "next-intl/server";
import { requirePrivatePools } from "@/server/auth/session";
import { PoolHead } from "../pool-head";
import { poolOf } from "../pool-of";

/** What is in a private pool. */
export default async function PrivatePoolPage({
  params,
  searchParams,
}: PageProps<"/pool/private/[poolId]">) {
  const { user } = await requirePrivatePools();
  const [pool, { joined }, t] = await Promise.all([
    poolOf(user.id, params),
    searchParams,
    getTranslations("pool.private"),
  ]);
  return (
    <>
      <PoolHead pool={pool} part="tracks" />
      {joined === "1" ? (
        <p role="status" className="max-w-xl text-success">
          {t("joined")}
        </p>
      ) : null}
      <p className="text-muted-foreground">{t("noTracks")}</p>
    </>
  );
}
