import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Disclosure } from "@/components/disclosure";
import { buttonVariants } from "@/components/ui/button";
import { requirePrivatePools } from "@/server/auth/session";
import { marksAreOn } from "@/server/services/marked-downloads";
import { PRIVATE_POOL_TRACKS } from "@/server/domain/private-pool";
import { trackName } from "@/server/domain/tracks";
import { tracksToAdd } from "@/server/services/private-pool-tracks";
import { PoolHead } from "../../pool-head";
import { poolOf } from "../../pool-of";
import { addTrackAction } from "../../track-actions";
import { AddTrackForm } from "./add-track-form";

/** An artist puts a track of their own in a private pool, where the pool lets them. */
export default async function AddTrackPage({
  params,
  searchParams,
}: PageProps<"/pool/private/[poolId]/add">) {
  const { user, membership } = await requirePrivatePools();
  const [pool, { track: asked }, t, tStatement, marksOn] = await Promise.all([
    poolOf(user.id, params),
    searchParams,
    getTranslations("pool.private.add"),
    // The same statement as for the track pool, in the same words.
    getTranslations("tracks.pool"),
    marksAreOn(),
  ]);
  const offered = membership && (await tracksToAdd(membership.workspaceId, user.id, pool.id));
  if (!offered) notFound();
  const named = offered.tracks.map((track) => ({ ...track, name: trackName(track) }));
  const ready = named.filter((track) => track.problem === null);
  const others = named.filter((track) => track.problem !== null);
  return (
    <>
      <PoolHead pool={pool} part="tracks" />
      <section aria-labelledby="add" className="flex max-w-xl flex-col gap-5">
        <h2 id="add" className="font-pixel text-2xl">
          {t("title")}
        </h2>
        {offered.closed ? (
          <p className="border-s-4 border-signal ps-4 text-sm">
            {t(`problem.${offered.closed}`, { count: PRIVATE_POOL_TRACKS })}
          </p>
        ) : ready.length > 0 ? (
          <>
            <p className="text-sm text-muted-foreground">{t("text")}</p>
            <AddTrackForm
              action={addTrackAction.bind(null, pool.id)}
              tracks={ready.map(({ trackId, name }) => ({ id: trackId, name }))}
              first={ready.some(({ trackId }) => trackId === asked) ? String(asked) : ""}
              rights={tStatement("rights")}
              rightsHint={tStatement("rightsHint")}
              downloadsHint={
                marksOn
                  ? `${tStatement("downloads.marked")} ${tStatement("downloads.uploadHint")}`
                  : tStatement("downloads.unmarked")
              }
            />
          </>
        ) : (
          <div className="flex flex-col items-start gap-4">
            <p>{t(others.length > 0 ? "noneReady" : "none")}</p>
            <Link href="/tracks/new" className={buttonVariants({ variant: "outline" })}>
              {t("newTrack")}
            </Link>
          </div>
        )}
      </section>
      {others.length > 0 && !offered.closed ? (
        <section aria-labelledby="others" className="max-w-xl">
          <Disclosure
            heading={
              <h2 id="others" className="font-pixel">
                {t("others", { count: others.length })}
              </h2>
            }
            // The reason why the track they came from is not there to choose.
            defaultOpen={ready.length === 0 || others.some(({ trackId }) => trackId === asked)}
          >
            <ul className="flex flex-col divide-y">
              {others.map(({ trackId, name, problem }) => (
                <li key={trackId} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
                  <Link
                    href={`/tracks/${trackId}`}
                    className="tap-room self-start wrap-anywhere underline underline-offset-4"
                  >
                    <bdi>{name}</bdi>
                  </Link>
                  {problem ? (
                    <p className="text-sm text-muted-foreground">{t(`problem.${problem}`)}</p>
                  ) : null}
                </li>
              ))}
            </ul>
          </Disclosure>
        </section>
      ) : null}
    </>
  );
}
