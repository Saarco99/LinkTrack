import { useTranslations } from "next-intl";
import { isEmptyMoreFromMe, type MoreFromMe } from "@/server/domain/more-from-me";

/**
 * "More from me" at the bottom of a listening page: plain links that open in a
 * new tab, with no player and nothing loaded from another site (CLAUDE.md §2
 * rule 5). Apart from the artist's profile links, which stay where they are.
 * No hooks but useTranslations, so the look editor's preview shows it too.
 */
export function MoreFromMeSection({
  links,
  artistName,
}: {
  links: MoreFromMe;
  artistName: string | null;
}) {
  const t = useTranslations("listen.moreFromMe");
  if (isEmptyMoreFromMe(links)) return null;
  return (
    <section
      aria-labelledby="more-from-me-heading"
      className="flex flex-col gap-3 pixel-box border bg-card p-5 text-sm"
    >
      <h2 id="more-from-me-heading" className="font-pixel text-xl">
        {artistName ? t("heading", { artist: artistName }) : t("headingNoName")}
      </h2>
      <ul className="flex flex-col gap-2">
        {links.pressKit ? (
          <li>
            <a
              href={links.pressKit}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium underline underline-offset-4 hover:text-primary-ink"
            >
              {t("pressKit")}
            </a>
          </li>
        ) : null}
        {links.released.map((link, index) => (
          <li key={index} className="min-w-0 break-words">
            <a
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-4 hover:text-primary-ink"
            >
              {link.title}
            </a>
          </li>
        ))}
      </ul>
      {links.released.length > 0 ? (
        <p className="text-xs text-muted-foreground">{t("releasedHint")}</p>
      ) : null}
    </section>
  );
}
