import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { getArtistFormatter } from "@/i18n/artist-formatter";
import type { ContactListSummary } from "@/server/repositories/contact-lists";

/** "Last campaign with these people: Summer promo, 3 Jun 2026", or that there was none. */
export async function LastCampaign({ last }: { last: ContactListSummary["lastCampaign"] }) {
  const [t, format] = await Promise.all([getTranslations("contacts.lists"), getArtistFormatter()]);
  return (
    <p className="text-sm text-muted-foreground">
      {last
        ? t.rich("lastCampaign", {
            name: last.name,
            date: format.dateTime(last.createdAt, { dateStyle: "medium" }),
            link: (chunks) => (
              <Link href={`/campaigns/${last.id}`} className="underline hover:text-foreground">
                {chunks}
              </Link>
            ),
          })
        : t("noCampaign")}
    </p>
  );
}
