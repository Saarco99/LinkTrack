import { useTranslations } from "next-intl";
import { buttonVariants } from "@/components/ui/button";
import type { OutNowButton } from "./out-now";

/**
 * Plain links to where a track is out: no store logo, no script, no address of
 * this page. Presses are not counted; only a single track's Out now page does.
 */
export function StoreLinks({ name, links }: { name: string; links: readonly OutNowButton[] }) {
  const t = useTranslations("listen.outNow");
  return (
    <ul className="flex flex-wrap gap-2" aria-label={t("buttonsFor", { track: name })}>
      {links.map((link) => (
        <li key={link.store} className="max-w-full">
          <a
            href={link.url}
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
            className={buttonVariants({ variant: "outline" })}
          >
            {link.label ?? t("listen")}
            <span className="sr-only"> {t("opensNewTab")}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** The same with "Out now" above it, on a page of several tracks (a release, a catalog). */
export function OutNowLinks({ name, links }: { name: string; links: readonly OutNowButton[] }) {
  const t = useTranslations("listen.outNow");
  return (
    <div className="flex flex-col gap-2">
      <p className="font-pixel text-sm text-primary">{t("banner")}</p>
      <StoreLinks name={name} links={links} />
    </div>
  );
}
