import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { PageTitle } from "@/components/page-title";
import { cn } from "@/lib/utils";
import { privatePoolRights } from "@/server/domain/private-pool";
import type { PrivatePoolInside } from "@/server/repositories/private-pool-access";

const PARTS = { tracks: "", people: "/people", settings: "/settings" } as const;
type Part = keyof typeof PARTS;

/** The name of the pool and the way to its parts, on top of each of them. */
export async function PoolHead({ pool, part }: { pool: PrivatePoolInside; part: Part }) {
  const t = await getTranslations("pool.private");
  const { run } = privatePoolRights(pool.role, pool.adders);
  const parts: Part[] = ["tracks", "people", ...(run ? (["settings"] as const) : [])];
  return (
    <div className="flex flex-col gap-4">
      <Link
        href="/pool/private"
        className="tap-room self-start text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
      >
        {t("all")}
      </Link>
      <PageTitle tagline="privatePool">
        <bdi className="wrap-anywhere">{pool.name}</bdi>
      </PageTitle>
      <nav aria-label={t("parts")} className="max-w-xl">
        <ul className="flex">
          {parts.map((one) => (
            <li key={one} className="min-w-0 flex-1">
              <Link
                href={`/pool/private/${pool.id}${PARTS[one]}`}
                aria-current={part === one ? "page" : undefined}
                className={cn(
                  "flex min-h-11 items-center justify-center border-b-2 py-2 font-pixel focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                  part === one
                    ? "border-primary-ink"
                    : "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                {t(`tabs.${one}`)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
