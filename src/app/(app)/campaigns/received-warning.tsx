import { getTranslations } from "next-intl/server";
import { getArtistFormatter } from "@/i18n/artist-formatter";
import type { ReceivedWarning } from "@/server/domain/campaigns";

/** They already got this track or release, or it is on its way: a warning, never a block. */
export async function ReceivedWarningText({ received }: { received: ReceivedWarning }) {
  const [t, tChannels, format] = await Promise.all([
    getTranslations("campaigns.received"),
    getTranslations("sent.channels"),
    getArtistFormatter(),
  ]);
  const channel = tChannels(received.channel);
  return received.sentAt
    ? t(`${received.what}.sent`, {
        channel,
        date: format.dateTime(received.sentAt, { dateStyle: "medium" }),
      })
    : t(`${received.what}.onItsWay`, { channel });
}
