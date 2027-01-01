import { ActionForm } from "@/components/action-form";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Button, buttonVariants } from "@/components/ui/button";
import { listAssistedQueue } from "@/server/repositories/assisted-queue";
import { markOpenedSentAction } from "../actions";

/**
 * A message that waits to be sent by hand, though its link was opened: the
 * artist most likely sent it and forgot to say so. Only their press marks it.
 */
export async function OpenedQuestion({
  workspaceId,
  contactId,
  name,
}: {
  workspaceId: string;
  contactId: string;
  name: string;
}) {
  const waiting = await listAssistedQueue(workspaceId, { contactId });
  const opened = waiting.filter((item) => item.opened && item.notContactable === null);
  if (opened.length === 0) return null;
  const [t, tChannels] = await Promise.all([
    getTranslations("queue"),
    getTranslations("sent.channels"),
  ]);
  return (
    <ul className="flex flex-col gap-3">
      {opened.map((item) => (
        <li
          key={item.messageId}
          className="flex flex-wrap items-center gap-x-4 gap-y-2 border-s-2 border-signal ps-3 text-sm"
        >
          <div className="min-w-0">
            <p>{t("opened.question", { name })}</p>
            <p className="text-muted-foreground">
              {t("campaignLine", { track: item.trackTitle, campaign: item.campaignName })} ·{" "}
              {tChannels(item.channel)}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <ActionForm action={markOpenedSentAction.bind(null, contactId, item.messageId)}>
              <Button type="submit">{t("opened.yes")}</Button>
            </ActionForm>
            <Link
              href={`/sent/queue?campaign=${item.campaignId}`}
              className={buttonVariants({ variant: "outline" })}
            >
              {t("opened.notYet")}
            </Link>
          </div>
        </li>
      ))}
    </ul>
  );
}
