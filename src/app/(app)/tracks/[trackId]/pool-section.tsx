import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { DeviceTime } from "@/components/device-time";
import { Disclosure } from "@/components/disclosure";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { PendingButton } from "@/components/pending-button";
import { buttonVariants } from "@/components/ui/button";
import { compactPeaks } from "@/server/domain/audio";
import { closestGenre } from "@/server/domain/pool";
import type { ChartPlace } from "@/server/domain/pool-chart";
import { firstClipStart, lastClipStart } from "@/server/domain/pool-clip";
import { trackAudioSrc } from "@/server/domain/stream-copy";
import type { TrackAudioView } from "@/server/repositories/track-audio";
import { getPoolStanding, isInPool } from "@/server/services/pool";
import { poolPlaces } from "@/server/services/pool-chart";
import { writersAbout, WRITERS_SHOWN, type TrackWriter } from "@/server/services/pool-chats";
import { poolResults, type PoolResults } from "@/server/services/pool-results";
import {
  moveShortAction,
  putInPoolAction,
  setTakesMessagesAction,
  takeOutOfPoolAction,
} from "./pool-actions";
import { PutInPoolForm } from "./put-in-pool-form";
import { MoveShort } from "./short-picker";
import { TakeOutOfPool } from "./take-out-of-pool";

/**
 * The track pool on the track page (ADR-0007): put it in, see until when it is
 * in, take it out. The page shows this only to artists the pool is open to,
 * and to an artist whose track is still in.
 */
export async function PoolSection({
  workspaceId,
  track,
  audio,
  open,
}: {
  workspaceId: string;
  /** With the genre as the artist typed it. */
  track: {
    id: string;
    title: string;
    genre: string | null;
    artworkUrl: string | null;
    highlightSeconds: number | null;
  };
  audio: TrackAudioView | null;
  /** Whether the pool is open to this artist. */
  open: boolean;
}) {
  const trackId = track.id;
  // Off for most artists for now: then a track page asks one small question.
  if (!open && !(await isInPool(workspaceId, trackId))) return null;
  const [t, tGenres, standing, results, writers, places] = await Promise.all([
    getTranslations("tracks.pool"),
    getTranslations("genres"),
    getPoolStanding(workspaceId, trackId),
    poolResults(workspaceId, trackId),
    writersAbout(workspaceId, trackId),
    poolPlaces(workspaceId, trackId),
  ]);
  if (!standing) return null;
  const shortTrack = shortTrackOf(track, audio);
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
              <div className="flex flex-col items-start gap-1">
                <p role="status" className="text-sm">
                  {t(standing.takesMessages ? "messages.on" : "messages.off")}
                </p>
                <form
                  action={setTakesMessagesAction.bind(null, trackId, !standing.takesMessages)}
                  aria-describedby="pool-messages-hint"
                >
                  <PendingButton variant="outline" size="sm">
                    {t(standing.takesMessages ? "messages.turnOff" : "messages.turnOn")}
                  </PendingButton>
                </form>
                <p id="pool-messages-hint" className="text-xs text-muted-foreground">
                  {t("messages.goOn")}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <TakeOutOfPool action={takeOutOfPoolAction.bind(null, trackId)} />
                {open ? (
                  <Link href="/pool" className={buttonVariants({ variant: "ghost" })}>
                    {t("openPool")}
                  </Link>
                ) : null}
              </div>
              <p className="text-xs text-muted-foreground">{t("takeOutNote")}</p>
              {shortTrack && open && !standing.silent ? (
                <MoveShort
                  action={moveShortAction.bind(null, trackId)}
                  track={shortTrack}
                  start={Math.min(standing.clipStart, lastClipStart(shortTrack.durationMs))}
                />
              ) : null}
            </>
          ) : (
            <>
              {decided ? null : (
                <p className="max-w-xl text-sm text-muted-foreground">{t("intro")}</p>
              )}
              {standing.problem === null ? (
                <PutInPoolForm
                  action={putInPoolAction.bind(null, trackId)}
                  suggested={closestGenre(track.genre)}
                  allowed={standing.allowed ?? 1}
                  short={
                    shortTrack && {
                      track: shortTrack,
                      first: firstClipStart({
                        durationMs: shortTrack.durationMs,
                        highlightSeconds: track.highlightSeconds,
                        peaks: audio?.peaks ?? null,
                      }),
                    }
                  }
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
          {results ? (
            <PoolNumbers results={results} places={places} running={standing.state === "in"} />
          ) : null}
          {writers.length > 0 ? <PoolWriters writers={writers} /> : null}
        </div>
      </Disclosure>
    </section>
  );
}

/** The track to choose the 45 seconds on, or null when there is nothing to choose. */
function shortTrackOf(
  track: { id: string; title: string; artworkUrl: string | null },
  audio: TrackAudioView | null,
) {
  const peaks = compactPeaks(audio?.peaks ?? null);
  if (!audio || !peaks || audio.durationMs === null || lastClipStart(audio.durationMs) === 0) {
    return null;
  }
  return {
    id: track.id,
    href: `/tracks/${track.id}`,
    src: trackAudioSrc(track.id, audio),
    title: track.title,
    artworkUrl: track.artworkUrl,
    peaks,
    durationMs: audio.durationMs,
  };
}

const NUMBERS = ["listeners", "plays", "heardMost", "likes", "wouldPlay"] as const;

/** Numbers of the stay that runs, or of the last one. Never who, and never mixed with private links. */
async function PoolNumbers({
  results,
  places,
  running,
}: {
  results: PoolResults;
  places: ChartPlace[];
  running: boolean;
}) {
  const [t, tGenres] = await Promise.all([
    getTranslations("tracks.pool.results"),
    getTranslations("genres"),
  ]);
  return (
    <div className="flex flex-col gap-3 border-t pt-4">
      <h3 className="font-pixel text-base">{t(running ? "now" : "lastTime")}</h3>
      {places.length > 0 ? (
        <ul className="flex flex-col gap-1 text-signal">
          {places.map(({ genre, place }) => (
            <li key={genre ?? "all"}>
              {genre === null
                ? t("places.all", { place })
                : t("places.genre", { place, genre: tGenres(genre) })}
            </li>
          ))}
        </ul>
      ) : null}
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

/** Who wrote to the artist from this track. What they wrote is in the chat, and only there. */
async function PoolWriters({ writers }: { writers: TrackWriter[] }) {
  const [t, tRoles] = await Promise.all([
    getTranslations("tracks.pool.writers"),
    getTranslations("pool.roles"),
  ]);
  return (
    <div className="flex flex-col gap-3 border-t pt-4">
      <h3 className="font-pixel text-base">{t("title")}</h3>
      {writers.length < WRITERS_SHOWN ? null : (
        <p className="text-sm text-muted-foreground">{t("newest", { count: WRITERS_SHOWN })}</p>
      )}
      <ul className="flex flex-col">
        {writers.map(({ chatId, name, role, at }) => (
          <li key={chatId} className="flex min-w-0 flex-wrap items-center gap-x-2 text-sm">
            <Link
              href={`/pool/inbox/${chatId}`}
              className="inline-flex min-h-11 max-w-full items-center wrap-anywhere underline underline-offset-4"
            >
              <bdi>{name}</bdi>
            </Link>
            <span className="text-muted-foreground">
              {tRoles(role)} · <DeviceTime at={at} />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
