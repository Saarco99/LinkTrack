import type { useTranslations } from "next-intl";

type Translate = ReturnType<typeof useTranslations<"campaigns.settings">>;

export interface SettingsInWords {
  /** Null while what is typed is not a number of days. */
  linkExpiryDays: number | null;
  allowDownload: boolean;
  /** Left out where the artist does not set them, such as in a preset. */
  feedbackBeforeDownload?: boolean;
  playLimit?: number | null;
  /** Left out when there is one account, because then there is nothing to mix up. */
  from?: string | null;
}

/** The link settings in one line: "Link works for 30 days · Downloads off". */
export function settingsLine(t: Translate, settings: SettingsInWords): string {
  const { linkExpiryDays, allowDownload, feedbackBeforeDownload, playLimit, from } = settings;
  return [
    linkExpiryDays === null ? t("line.noDays") : t("line.days", { count: linkExpiryDays }),
    t("line.downloads", {
      state: !allowDownload ? "off" : feedbackBeforeDownload ? "feedback" : "on",
    }),
    ...(playLimit ? [t("line.plays", { count: playLimit })] : []),
    ...(from ? [t("line.from", { email: from })] : []),
  ].join(" · ");
}
