import type { useTranslations } from "next-intl";
import type { MessageValues, StartKey, StartTexts } from "@/server/domain/message-compose";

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

/**
 * The text a new preset starts with. A preset greets with the nickname, which
 * is the first name for everyone without one.
 */
export function presetText(
  t: ReturnType<typeof useTranslations<"campaigns.message">>,
): MessageValues {
  const firstName = "{{nickname}}";
  const track = "{{track}}";
  return {
    subject: t("defaultSubject", { firstName, track }),
    body: t("defaultBody", {
      firstName,
      track,
      listenLink: "{{listen_link}}",
      artist: "{{artist}}",
    }),
  };
}
