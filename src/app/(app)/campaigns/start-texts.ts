import type { useTranslations } from "next-intl";
import type { StartKey, StartTexts } from "@/server/domain/message-compose";

type Translate = ReturnType<typeof useTranslations<"campaigns.message.starts">>;

/**
 * The texts under "Start from", in the stored format. The fields go in as
 * values, because braces are syntax in translated messages.
 */
export function startTexts(t: Translate): StartTexts {
  const fields = {
    firstName: "{{first_name}}",
    track: "{{track}}",
    listenLink: "{{listen_link}}",
    artist: "{{artist}}",
  };
  const text = (key: StartKey) => ({
    subject: t(`${key}.subject`, fields),
    body: t(`${key}.body`, fields),
  });
  return { friend: text("friend"), dj: text("dj"), label: text("label") };
}
