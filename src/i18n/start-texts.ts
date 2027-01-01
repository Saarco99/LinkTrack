import type { useTranslations } from "next-intl";
import { START_KEYS, type MessageValues, type StartKey } from "@/server/domain/message-compose";

type Translate = ReturnType<typeof useTranslations<"campaigns.message.starts">>;

/**
 * One text to start a message from, in the stored format. The fields go in as
 * values, because braces are syntax in translated messages.
 */
function startText(t: Translate, key: StartKey, firstName = "{{first_name}}"): MessageValues {
  const fields = {
    firstName,
    track: "{{track}}",
    listenLink: "{{listen_link}}",
    artist: "{{artist}}",
  };
  return { subject: t(`${key}.subject`, fields), body: t(`${key}.body`, fields) };
}

/** What a message begins with until the artist picks a template for new campaigns. */
export const openingStart = (t: Translate): MessageValues => startText(t, "friend");

/** The templates a new workspace begins with. They are the artist's from then on. */
export const starterTemplates = (t: Translate): (MessageValues & { name: string })[] =>
  START_KEYS.map((key) => ({ name: t(`${key}.label`), ...startText(t, key) }));

/**
 * The text a new preset starts with. A preset greets with the nickname, which
 * is the first name for everyone without one.
 */
export const presetText = (t: Translate): MessageValues => startText(t, "friend", "{{nickname}}");
