import Link from "next/link";
import { useTranslations } from "next-intl";
import { PixelIcon } from "@/components/pixel/icons";
import { cn } from "@/lib/utils";
import { ACCOUNTS, type AccountKey } from "./accounts";

/**
 * The two accounts of an artist who also listens, one press from each other.
 * It stands right under the top bar of a phone in both, so nothing moves on the
 * way. Wide screens have both in the sidebar.
 */
export function AccountSwitch({ here }: { here: AccountKey }) {
  const t = useTranslations("nav.accounts");
  return (
    <nav aria-label={t("label")}>
      <ul className="grid grid-cols-2 gap-1 pixel-box border bg-card p-1">
        {ACCOUNTS.map(({ key, href, icon }) => (
          <li key={key}>
            <Link
              href={href}
              aria-current={key === here ? "true" : undefined}
              className={cn(
                "flex h-full min-h-11 items-center justify-center gap-2 px-2 py-1.5 text-center font-pixel text-sm",
                "focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                key === here
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <PixelIcon name={icon} className="shrink-0" />
              {t(`${key}.short`)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
