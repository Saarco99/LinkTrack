import { useFormatter, useTranslations } from "next-intl";
import type { AssistedChannel } from "@/server/domain/assisted-queue";

/** How many messages the artist sends, naming only the channels that are used. */
export function ByHandLine({
  count,
  channels,
}: {
  count: number;
  channels: readonly AssistedChannel[];
}) {
  const t = useTranslations("queue");
  const tChannels = useTranslations("sent.channels");
  const format = useFormatter();
  return t("byHand", {
    count,
    channels: format.list(
      channels.map((channel) => tChannels(channel)),
      { type: "conjunction" },
    ),
  });
}
