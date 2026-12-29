import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { DeviceTime } from "@/components/device-time";
import { Disclosure } from "@/components/disclosure";
import { Button, buttonVariants } from "@/components/ui/button";
import { closestGenre } from "@/server/domain/pool";
import { getPoolStanding } from "@/server/services/pool";
import { putInPoolAction, takeOutOfPoolAction } from "./pool-actions";
import { PutInPoolForm } from "./put-in-pool-form";

/**
 * The track pool on the track page (ADR-0007): put it in, see until when it is
 * in, take it out. The page shows this only to artists the pool is open to,
 * and to an artist whose track is still in.
 */
export async function PoolSection({
  workspaceId,
  trackId,
  genre,
  open,
}: {
  workspaceId: string;
  trackId: string;
  /** The genre as the artist typed it for the track. */
  genre: string | null;
  /** Whether the pool is open to this artist. */
  open: boolean;
}) {
  const [t, tGenres, standing] = await Promise.all([
    getTranslations("tracks.pool"),
    getTranslations("genres"),
    getPoolStanding(workspaceId, trackId),
  ]);
  if (!standing || (!open && standing.state === "out")) return null;
  return (
    <section aria-labelledby="pool-heading">
      <Disclosure
        heading={
          <h2 id="pool-heading" className="font-pixel text-xl">
            {t("title")}
          </h2>
        }
        note={t(`note.${standing.state}`)}
        defaultOpen={standing.state === "in"}
      >
        <div className="flex flex-col gap-4">
          {standing.state === "in" ? (
            <>
              <p>{t.rich("inUntil", { date: () => <DeviceTime at={standing.endsAt} /> })}</p>
              <p className="text-sm text-muted-foreground">
                {standing.genres.map((id) => tGenres(id)).join(" · ")}
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <form action={takeOutOfPoolAction.bind(null, trackId)}>
                  <Button type="submit" variant="outline">
                    {t("takeOut")}
                  </Button>
                </form>
                {open ? (
                  <Link href="/pool" className={buttonVariants({ variant: "ghost" })}>
                    {t("openPool")}
                  </Link>
                ) : null}
              </div>
              <p className="text-xs text-muted-foreground">{t("takeOutNote")}</p>
            </>
          ) : (
            <>
              <p className="max-w-xl text-sm text-muted-foreground">{t("intro")}</p>
              {standing.problem === null ? (
                <PutInPoolForm
                  action={putInPoolAction.bind(null, trackId)}
                  suggested={closestGenre(genre)}
                  allowed={standing.allowed}
                />
              ) : (
                <p className="max-w-xl">
                  {t(`problem.${standing.problem}`, { count: standing.allowed })}
                  {standing.restsUntil ? (
                    <>
                      {" "}
                      {t.rich("restsUntil", {
                        date: () => <DeviceTime at={standing.restsUntil as Date} />,
                      })}
                    </>
                  ) : null}
                </p>
              )}
            </>
          )}
        </div>
      </Disclosure>
    </section>
  );
}
