import type { useTranslations } from "next-intl";
import type { ProfileLinkName } from "@/server/domain/artist-profile";
import type { Show } from "@/server/domain/artist-page/parts";

/** Our own words on an artist page. Everything else on it is the artist's. */
export interface PageTexts {
  locale: string;
  profiles: string;
  profile: Record<ProfileLinkName, string>;
  /** A shop without a name of its own. */
  listen: string;
  cover: (title: string) => string;
  tickets: string;
  nextShow: (show: Pick<Show, "date" | "city" | "place">, now: Date) => string;
  bookingHint: string;
  made: string;
  privacy: string;
  report: string;
  /** That visits are counted, and how. */
  counted: string;
  /** The same on a page that plays something. */
  countedPlays: string;
  play: (title: string) => string;
  pause: (title: string) => string;
  /** When the sound of a track did not come. */
  noSound: string;
  share: string;
  /** After the address was copied, where a browser has no window to share. */
  copied: string;
}

type Translate = ReturnType<typeof useTranslations<"artistPage.page">>;

/** A date of a show is a day without an hour or a time zone: UTC shows it as it was typed. */
export function showDay(date: string, locale: string, options: Intl.DateTimeFormatOptions): string {
  const day = new Date(`${date}T00:00:00Z`);
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(day);
}

/** The year belongs to a date only when it is another one than now. */
export const yearIfOther = (date: string, now: Date): Intl.DateTimeFormatOptions =>
  Number(date.slice(0, 4)) === now.getUTCFullYear() ? {} : { year: "numeric" };

/** For the server (getTranslations) and for the preview (useTranslations). */
export function pageTextsOf(t: Translate, locale: string): PageTexts {
  return {
    locale,
    profiles: t("profiles"),
    profile: {
      soundcloud: t("profile.soundcloud"),
      instagram: t("profile.instagram"),
      spotify: t("profile.spotify"),
      beatport: t("profile.beatport"),
      bandcamp: t("profile.bandcamp"),
      website: t("profile.website"),
    },
    listen: t("listen"),
    cover: (title) => t("cover", { title }),
    tickets: t("tickets"),
    nextShow: ({ date, city, place }, now) =>
      t("nextShow", {
        date: showDay(date, locale, { day: "numeric", month: "long", ...yearIfOther(date, now) }),
        place: city ?? place,
      }),
    bookingHint: t("bookingHint"),
    made: t("made"),
    privacy: t("privacy"),
    report: t("report"),
    counted: t("counted"),
    countedPlays: t("countedPlays"),
    play: (title) => t("play", { title }),
    pause: (title) => t("pause", { title }),
    noSound: t("noSound"),
    share: t("share"),
    copied: t("copied"),
  };
}
