import { useFormatter, useTranslations } from "next-intl";
import type { ReceivedWarning } from "@/server/domain/campaigns";

/** They already got this track or release, or it is on its way: a warning, never a block. */
export function ReceivedWarningText({
  received,
  stillAddable = false,
}: {
  received: ReceivedWarning;
  /** Where people are picked, the line also says that the warning does not block. */
  stillAddable?: boolean;
}) {
  const t = useTranslations("campaigns.received");
  const tChannels = useTranslations("sent.channels");
  const format = useFormatter();
  const channel = tChannels(received.channel);
  const warning = received.sentAt
    ? t(`${received.what}.sent`, {
        channel,
        date: format.dateTime(received.sentAt, { dateStyle: "medium" }),
      })
    : t(`${received.what}.onItsWay`, { channel });
  return stillAddable ? t("canStillAdd", { warning }) : warning;
}
