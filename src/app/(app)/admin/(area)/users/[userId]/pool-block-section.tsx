import { ActionForm } from "@/components/action-form";
import { getFormatter, getTranslations } from "next-intl/server";
import { PendingButton } from "@/components/pending-button";
import { poolIsOff } from "@/server/services/listeners";
import { getPoolBlock } from "@/server/services/pool-reports";
import { blockFromPoolAction, unblockFromPoolAction } from "../../pool/actions";
import { ReasonForm } from "../../pool/reason-form";

/** Shuts one account out of the track pool, or lets it back in. The page checked the admin. */
export async function PoolBlockSection({ userId }: { userId: string }) {
  const block = await getPoolBlock(userId);
  if (!block && poolIsOff()) return null;
  const [t, format] = await Promise.all([getTranslations("admin.user"), getFormatter()]);
  return (
    <section aria-labelledby="pool-block-heading" className="flex flex-col gap-3">
      <h3 id="pool-block-heading" className="font-pixel text-base">
        {t("poolHeading")}
      </h3>
      {block ? (
        <>
          <p>
            {t("poolBlockedSince", {
              when: format.dateTime(block.createdAt, { dateStyle: "medium", timeStyle: "short" }),
            })}
          </p>
          <p className="wrap-anywhere">{t("reasonWas", { reason: block.reason })}</p>
          <ActionForm action={unblockFromPoolAction.bind(null, userId)}>
            <PendingButton>{t("poolUnblock")}</PendingButton>
          </ActionForm>
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{t("poolExplain")}</p>
          <ReasonForm
            action={blockFromPoolAction.bind(null, userId)}
            label={t("poolReason")}
            hint={t("poolReasonHint")}
            button={t("poolBlock")}
          />
        </>
      )}
    </section>
  );
}
