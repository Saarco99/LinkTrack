import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { DeviceTime } from "@/components/device-time";
import { StoreLinks } from "@/components/listen/out-now-links";
import { PixelIcon, type PixelIconName } from "@/components/pixel/icons";
import { cn } from "@/lib/utils";
import type { PoolNewsKind } from "@/server/domain/pool-news";
import type { PoolNews } from "@/server/services/pool-news";
import { ReadNews } from "./read-news";

const ICON: Record<PoolNewsKind, PixelIconName> = {
  liked_ends: "clock",
  top_ten: "up",
  listeners: "headphones",
  time_over: "check",
  download_allowed: "download",
  out_now: "disc",
};

const addressOf = ({ trackId, entryId }: PoolNews): string | null =>
  // The artist's page of it, with the part about the pool open.
  trackId ? `/tracks/${trackId}#pool-heading` : entryId ? `/pool?track=${entryId}` : null;

export async function NewsList({
  news,
  isOpen,
}: {
  news: PoolNews[];
  /** Whether the pool is there for this person: else no track can go in. */
  isOpen: boolean;
}) {
  const [t, tInbox] = await Promise.all([
    getTranslations("pool.news"),
    getTranslations("pool.inbox"),
  ]);
  const [newest] = news;
  return (
    <>
      {newest?.isNew ? <ReadNews newestId={newest.id} /> : null}
      <ul aria-label={tInbox("notifications")} className="flex flex-col divide-y">
        {news.map((one) => {
          const address = addressOf(one);
          const title = <bdi className="font-medium">{one.title ?? t("withheld")}</bdi>;
          return (
            <li key={one.id} className="flex items-start gap-3 py-4">
              <PixelIcon
                name={ICON[one.kind]}
                className={cn("mt-1", one.isNew ? "text-signal" : "text-muted-foreground")}
              />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <p className="wrap-anywhere">
                  {one.isNew ? <span className="sr-only">{t("new")} </span> : null}
                  {t.rich(one.kind, {
                    count: one.number ?? 0,
                    hasArtist: one.artist ? "yes" : "no",
                    artist: () => <bdi>{one.artist}</bdi>,
                    track: () =>
                      address ? (
                        <Link href={address} className="underline underline-offset-4">
                          {title}
                        </Link>
                      ) : (
                        title
                      ),
                  })}
                </p>
                {one.links.length > 0 ? (
                  <div className="py-2">
                    <StoreLinks name={one.title ?? t("withheld")} links={one.links} />
                  </div>
                ) : null}
                {one.secondChance && isOpen && address ? (
                  <p className="text-sm">
                    {t("secondChance")}{" "}
                    <Link href={address} className="underline underline-offset-4">
                      {t("putInAgain")}
                    </Link>
                  </p>
                ) : null}
                <DeviceTime at={one.at} className="text-xs text-muted-foreground" />
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
