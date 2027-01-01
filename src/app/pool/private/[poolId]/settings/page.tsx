import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requirePrivatePools } from "@/server/auth/session";
import { privatePoolRights } from "@/server/domain/private-pool";
import { changePoolAction, closePoolAction } from "../../actions";
import { EndButton } from "../../end-button";
import { PoolForm } from "../../pool-form";
import { PoolHead } from "../../pool-head";
import { poolOf } from "../../pool-of";

/** For whoever made the pool. */
export default async function PrivatePoolSettingsPage({
  params,
}: PageProps<"/pool/private/[poolId]/settings">) {
  const { user } = await requirePrivatePools();
  const pool = await poolOf(user.id, params);
  if (!privatePoolRights(pool.role, pool.adders).run) notFound();
  const t = await getTranslations("pool.private.settings");
  return (
    <>
      <PoolHead pool={pool} part="settings" />
      <PoolForm
        action={changePoolAction.bind(null, pool.id)}
        initial={{ name: pool.name, adders: pool.adders }}
        submit={t("save")}
      />
      <EndButton
        id="close"
        title={t("close.title")}
        text={t("close.text")}
        question={t("close.question")}
        action={closePoolAction.bind(null, pool.id)}
      >
        {t("close.button")}
      </EndButton>
    </>
  );
}
