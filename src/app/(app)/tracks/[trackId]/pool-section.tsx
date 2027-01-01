import { ActionForm } from "@/components/action-form";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { DeviceTime } from "@/components/device-time";
import { Disclosure } from "@/components/disclosure";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { PendingButton } from "@/components/pending-button";
import { buttonVariants } from "@/components/ui/button";
import { compactPeaks, formatPlayTime } from "@/server/domain/audio";
import type { ListenerRole } from "@/server/domain/listener-profile";
import { closestGenre } from "@/server/domain/pool";
import type { ChartPlace } from "@/server/domain/pool-chart";
import { firstClipStart, lastClipStart } from "@/server/domain/pool-clip";
import { trackAudioSrc } from "@/server/domain/stream-copy";
import type { TrackAudioView } from "@/server/repositories/track-audio";
import { CURVE_FROM, CURVE_KINDS } from "@/server/domain/pool-curve";
import { getPoolStanding, isInPool } from "@/server/services/pool";
import { poolPlaces } from "@/server/services/pool-chart";
import { poolCurves, type PoolCurves } from "@/server/services/pool-curves";
import { writersAbout, WRITERS_SHOWN, type TrackWriter } from "@/server/services/pool-chats";
import {
  PEOPLE_SHOWN,
  trackDownloads,
  type TrackDownloads,
} from "@/server/services/pool-downloads";
import { poolResults, type PoolResults } from "@/server/services/pool-results";
import { ChangeDownloads } from "./download-fields";
import {
  moveShortAction,
  putInPoolAction,
  setDownloadsAction,
  setTakesMessagesAction,
  takeOutOfPoolAction,
} from "./pool-actions";
import { PutInPoolForm } from "./put-in-pool-form";
import { MoveShort } from "./short-picker";
import { StopCurve } from "./stop-curve";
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
  marksOn,
}: {
  workspaceId: string;
  /** With the genre as the artist typed it. */
  track: {
    id: string;
    title: string;
    genre: string | null;
    artworkUrl: string | null;
    highlightSeconds: number | null;
    bpm: number | null;
    musicalKey: string | null;
  };
  audio: TrackAudioView | null;
  /** Whether the pool is open to this artist. */
  open: boolean;
  /** Whether this server can put a listener's mark into a copy. */
  marksOn: boolean;
}) {
  const trackId = track.id;
  // Off for most artists for now: then a track page asks one small question.
  if (!open && !(await isInPool(workspaceId, trackId))) return null;
  const [t, tGenres, standing, results, writers, downloads, places, curves] = await Promise.all([
    getTranslations("tracks.pool"),
    getTranslations("genres"),
    getPoolStanding(workspaceId, trackId),
    poolResults(workspaceId, trackId),
    writersAbout(workspaceId, trackId),
    trackDownloads(workspaceId, trackId),
    poolPlaces(workspaceId, trackId),
    poolCurves(workspaceId, trackId),
  ]);
  if (!standing) return null;
  const shortTrack = shortTrackOf(track, audio);
  // Somebody else's decision: the artist sees it without opening anything.
  const decided =
    standing.state === "out" && (standing.problem === "removed" || standing.problem === "blocked")
      ? standing.problem
      : null;
  const again = standing.state === "out" ? standing.secondChance : null;
  const mayGoInAgain = again !== null && standing.state === "out" && standing.problem === null;
  const note =
    standing.state === "in" && standing.silent
      ? "silent"
      : mayGoInAgain
        ? "again"
        : (decided ?? standing.state);
  // Where people began last time, for an artist who could choose another place.
  const lastStart =
    again && shortTrack ? Math.min(again.clipStart, lastClipStart(shortTrack.durationMs)) : null;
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
                <ActionForm
                  action={setTakesMessagesAction.bind(null, trackId, !standing.takesMessages)}
                >
                  <PendingButton variant="outline" size="sm" aria-describedby="pool-messages-hint">
                    {t(standing.takesMessages ? "messages.turnOff" : "messages.turnOn")}
                  </PendingButton>
                </ActionForm>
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
              <ChangeDownloads
                action={setDownloadsAction.bind(null, trackId)}
                downloads={standing.downloads}
                downloadFile={standing.downloadFile}
                marksOn={marksOn}
              />
            </>
          ) : (
            <>
              {decided || mayGoInAgain ? null : (
                <p className="max-w-xl text-sm text-muted-foreground">{t("intro")}</p>
              )}
              {mayGoInAgain ? (
                <div className="flex max-w-xl flex-col gap-2">
                  <p>{t("again.why", { count: again.listeners })}</p>
                  {lastStart === null ? null : (
                    <p>{t("again.short", { start: formatPlayTime(lastStart * 1000) })}</p>
                  )}
                </div>
              ) : null}
              {standing.problem === null ? (
                <PutInPoolForm
                  action={putInPoolAction.bind(null, trackId)}
                  suggested={closestGenre(track.genre)}
                  again={again}
                  bpm={track.bpm}
                  musicalKey={track.musicalKey}
                  allowed={standing.allowed ?? 1}
                  marksOn={marksOn}
                  short={
                    shortTrack && {
                      track: shortTrack,
                      first:
                        lastStart ??
                        firstClipStart({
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
                  {again ? <p className="max-w-xl">{t("again.full")}</p> : null}
                  {standing.reason === null ? null : (
                    <>
                      <p className="max-w-xl wrap-anywhere">
                        {t("why", { reason: standing.reason })}
                      </p>
                      <Link href="/help/report" className="text-sm underline underline-offset-4">
                        {t("disagree")}
                      </Link>
                      {standing.returnsUntil ? (
                        <ActionForm
                          action={takeOutOfPoolAction.bind(null, trackId)}
                          className="flex flex-col items-start gap-2"
                        >
                          <p className="max-w-xl text-sm text-muted-foreground">
                            {t.rich("returnsUntil", {
                              date: () => <DeviceTime at={standing.returnsUntil as Date} />,
                            })}
                          </p>
                          <PendingButton variant="outline">{t("keepOut")}</PendingButton>
                        </ActionForm>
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
          {curves ? <WherePeopleStop curves={curves} running={standing.state === "in"} /> : null}
          {writers.length > 0 ? <PoolWriters writers={writers} /> : null}
          <PoolDownloads
            downloads={downloads}
            canAnswer={standing.state === "in" && standing.downloads !== "nobody"}
          />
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

/** How far people got, second by second. Numbers only, and never of a few people. */
async function WherePeopleStop({ curves, running }: { curves: PoolCurves; running: boolean }) {
  const t = await getTranslations("tracks.pool.stops");
  // A stay that is over and had few people will not get more.
  if (!running && CURVE_KINDS.every((kind) => !curves[kind].ready)) return null;
  return (
    <div className="flex flex-col gap-4 border-t pt-4">
      <h3 className="font-pixel text-base">{t("title")}</h3>
      {CURVE_KINDS.map((kind) => {
        const shown = curves[kind];
        if (!shown.ready && !running) return null;
        return (
          <div key={kind} className="flex flex-col gap-2">
            <h4 className="text-sm font-medium">{t(kind)}</h4>
            {shown.ready ? (
              <StopCurve curve={shown.curve} label={t(`label.${kind}`)} />
            ) : (
              <p className="max-w-xl text-sm text-muted-foreground">
                {t(`few.${kind}`, { needed: CURVE_FROM, listeners: shown.listeners })}
              </p>
            )}
          </div>
        );
      })}
      <p className="max-w-xl text-xs text-muted-foreground">{t("note")}</p>
    </div>
  );
}

/** Who wrote to the artist from this track. What they wrote is in the chat, and only there. */
async function PoolWriters({ writers }: { writers: TrackWriter[] }) {
  const t = await getTranslations("tracks.pool.writers");
  return (
    <People
      title={t("title")}
      newest={writers.length < WRITERS_SHOWN ? null : t("newest", { count: WRITERS_SHOWN })}
      people={writers.map((writer) => ({
        ...writer,
        key: writer.chatId,
        says: <DeviceTime at={writer.at} />,
      }))}
    />
  );
}

/** Who asked for the file, and who has it. A download from the pool always comes with a name. */
async function PoolDownloads({
  downloads: { asked, downloaded, left },
  canAnswer,
}: {
  downloads: TrackDownloads;
  /** A yes would still give somebody the file. */
  canAnswer: boolean;
}) {
  const [t, tWriters] = await Promise.all([
    getTranslations("tracks.pool.downloads"),
    getTranslations("tracks.pool.writers"),
  ]);
  const newest = (shown: number) =>
    shown < PEOPLE_SHOWN ? null : tWriters("newest", { count: PEOPLE_SHOWN });
  return (
    <>
      {asked.length > 0 ? (
        <People
          title={t("asked")}
          newest={newest(asked.length)}
          people={asked.map(({ answer, ...person }) => ({
            ...person,
            key: person.userId,
            says: (
              <>
                <DeviceTime at={person.at} /> · {t(answer ?? (canAnswer ? "waiting" : "over"))}
              </>
            ),
          }))}
        />
      ) : null}
      {downloaded.length > 0 || left > 0 ? (
        <People
          title={t("downloaded")}
          newest={newest(downloaded.length)}
          people={downloaded.map(({ times, ...person }) => ({
            ...person,
            key: person.userId,
            says: t.rich("times", { count: times, date: () => <DeviceTime at={person.at} /> }),
          }))}
          after={left > 0 ? t("left", { count: left }) : null}
        />
      ) : null}
    </>
  );
}

/** A list of listeners, each with a way to their chat when there is one. */
async function People({
  title,
  newest,
  people,
  after = null,
}: {
  title: string;
  /** Said when the list stops before the end. */
  newest: string | null;
  people: {
    key: string;
    name: string;
    role: ListenerRole;
    chatId: string | null;
    says: ReactNode;
  }[];
  after?: string | null;
}) {
  const tRoles = await getTranslations("pool.roles");
  return (
    <div className="flex flex-col gap-3 border-t pt-4">
      <h3 className="font-pixel text-base">{title}</h3>
      {newest ? <p className="text-sm text-muted-foreground">{newest}</p> : null}
      {people.length > 0 ? (
        <ul className="flex flex-col">
          {people.map(({ key, name, role, chatId, says }) => (
            <li key={key} className="flex min-w-0 flex-wrap items-center gap-x-2 text-sm">
              {chatId ? (
                <Link
                  href={`/pool/inbox/${chatId}`}
                  className="inline-flex min-h-11 max-w-full items-center wrap-anywhere underline underline-offset-4"
                >
                  <bdi>{name}</bdi>
                </Link>
              ) : (
                <span className="inline-flex min-h-11 max-w-full items-center wrap-anywhere">
                  <bdi>{name}</bdi>
                </span>
              )}
              <span className="text-muted-foreground">
                {tRoles(role)} · {says}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {after ? <p className="text-sm text-muted-foreground">{after}</p> : null}
    </div>
  );
}
