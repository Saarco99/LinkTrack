import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { DeviceTime } from "@/components/device-time";
import { Disclosure } from "@/components/disclosure";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { PendingButton } from "@/components/pending-button";
import { buttonVariants } from "@/components/ui/button";
import { closestGenre } from "@/server/domain/pool";
import { getPoolStanding, isInPool } from "@/server/services/pool";
import { poolResults, type PoolResults } from "@/server/services/pool-results";
import { putInPoolAction, takeOutOfPoolAction } from "./pool-actions";
import { PutInPoolForm } from "./put-in-pool-form";
import { TakeOutOfPool } from "./take-out-of-pool";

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
  // Off for most artists for now: then a track page asks one small question.
  if (!open && !(await isInPool(workspaceId, trackId))) return null;
  const [t, tGenres, standing, results] = await Promise.all([
    getTranslations("tracks.pool"),
    getTranslations("genres"),
    getPoolStanding(workspaceId, trackId),
    poolResults(workspaceId, trackId),
  ]);
  if (!standing) return null;
  // Somebody else's decision: the artist sees it without opening anything.
  const decided =
    standing.state === "out" && (standing.problem === "removed" || standing.problem === "blocked")
      ? standing.problem
      : null;
  const note = standing.state === "in" && standing.silent ? "silent" : (decided ?? standing.state);
  return (
    <section aria-labelledby="pool-heading">
      <Disclosure
        heading={
          <h2 id="pool-heading" className="font-pixel text-xl">
            {t("title")}
          </h2>
        }
        note={<span role="status">{t(`note.${note}`)}</span>}
        defaultOpen={standing.state === "in" || decided !== null}
      >
        <div className="flex flex-col gap-4">
          {standing.state === "in" ? (
            <>
              <p>
                {t.rich(standing.silent ? "placeUntil" : "inUntil", {
                  date: () => <DeviceTime at={standing.endsAt} />,
                })}
              </p>
              {standing.silent ? (
                <Alert>
                  <AlertDescription>{t(`silent.${standing.silent}`)}</AlertDescription>
                </Alert>
              ) : null}
              <p className="text-sm text-muted-foreground">
                {standing.genres.map((id) => tGenres(id)).join(" · ")}
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <TakeOutOfPool action={takeOutOfPoolAction.bind(null, trackId)} />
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
              {decided ? null : (
                <p className="max-w-xl text-sm text-muted-foreground">{t("intro")}</p>
              )}
              {standing.problem === null ? (
                <PutInPoolForm
                  action={putInPoolAction.bind(null, trackId)}
                  suggested={closestGenre(genre)}
                  allowed={standing.allowed ?? 1}
                />
              ) : (
                <>
                  <p className="max-w-xl">
                    {t(`problem.${standing.problem}`, { count: standing.allowed ?? 1 })}
                    {standing.restsUntil ? (
                      <>
                        {" "}
                        {t.rich("restsUntil", {
                          date: () => <DeviceTime at={standing.restsUntil as Date} />,
                        })}
                      </>
                    ) : null}
                  </p>
                  {standing.reason === null ? null : (
                    <>
                      <p className="max-w-xl wrap-anywhere">
                        {t("why", { reason: standing.reason })}
                      </p>
                      <Link href="/help/report" className="text-sm underline underline-offset-4">
                        {t("disagree")}
                      </Link>
                      {standing.returnsUntil ? (
                        <form
                          action={takeOutOfPoolAction.bind(null, trackId)}
                          className="flex flex-col items-start gap-2"
                        >
                          <p className="max-w-xl text-sm text-muted-foreground">
                            {t.rich("returnsUntil", {
                              date: () => <DeviceTime at={standing.returnsUntil as Date} />,
                            })}
                          </p>
                          <PendingButton variant="outline">{t("keepOut")}</PendingButton>
                        </form>
                      ) : null}
                    </>
                  )}
                </>
              )}
            </>
          )}
          {results ? <PoolNumbers results={results} running={standing.state === "in"} /> : null}
        </div>
      </Disclosure>
    </section>
  );
}

const NUMBERS = ["listeners", "plays", "heardMost", "likes", "wouldPlay"] as const;

/** Numbers of the stay that runs, or of the last one. Never who, and never mixed with private links. */
async function PoolNumbers({ results, running }: { results: PoolResults; running: boolean }) {
  const t = await getTranslations("tracks.pool.results");
  return (
    <div className="flex flex-col gap-3 border-t pt-4">
      <h3 className="font-pixel text-base">{t(running ? "now" : "lastTime")}</h3>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {NUMBERS.map((number) => (
          <div key={number} className="flex min-w-0 flex-col-reverse justify-end gap-1">
            <dt className="text-xs text-muted-foreground">{t(number)}</dt>
            <dd className="font-pixel text-xl">{results[number]}</dd>
          </div>
        ))}
      </dl>
      <p className="max-w-xl text-xs text-muted-foreground">{t("note")}</p>
    </div>
  );
}
