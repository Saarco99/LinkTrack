"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { DeviceTime } from "@/components/device-time";
import { Disclosure } from "@/components/disclosure";
import type { ReleaseTracker } from "@/components/listen/listen-tracker";
import { PixelIcon } from "@/components/pixel/icons";
import { ChatSheet } from "@/components/pool/chat-sheet";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Genre } from "@/server/domain/genres";
import type { FullTrackAccess } from "@/server/domain/pool-full-track";
import type { FeedTrack } from "@/server/services/pool-feed";
import {
  feedTracksAction,
  fullTrackAccessAction,
  hideTrackAction,
  keepTrackAction,
  showAgainAction,
} from "../actions";
import { usePoolTrackers } from "../pool-visit";
import styles from "./feed.module.css";
import { ArtistSheet } from "./artist-sheet";
import { CopyLine } from "./copy-progress";
import { DownloadSheet } from "./download-sheet";
import { FeedSheet } from "./feed-sheet";
import { addressOf, type FeedAddress } from "./feed-address";
import { FeedTop } from "./feed-top";
import { FullTrackSheet } from "./full-track-sheet";
import { LockScreen } from "./lock-screen";
import { MoreSheet } from "./more-sheet";
import { copyInMaking, hasStarted, useDownloads } from "./use-downloads";
import { ChartRules, ForYouRules, OwnNumbers } from "./own-numbers";
import { Slide } from "./slide";
import { theSound, useSoundEvents, useSoundState } from "./the-sound";
import { useAhead, useFeedList, type LoadedTrack } from "./use-feed-list";
import { useIsOver } from "./use-is-over";

/** The feed stands still when no scrolling came for this long. */
const STILL_MS = 60;
/** And when a press asked for scrolling, it may take this long to begin. */
const BEGIN_MS = 250;
/** So many slides on each side are drawn, so that a swipe never meets an empty one. */
const DRAWN = 2;
/** How long a line over the feed stays. */
const SAID_MS = 8000;

const load = async (entryIds: string[]): Promise<FeedTrack[]> => {
  const tracks = await feedTracksAction(entryIds);
  // Signed out in another tab, for example.
  if (tracks === null) throw new Error("the pool is closed to this visitor");
  return tracks;
};

/** What is heard goes to the tracker of its track, in milliseconds of the whole of it. */
const listening = (trackers: ReleaseTracker, lengthOf: (entryId: string) => number | null) => ({
  onPlay: (entryId: string, seconds: number) =>
    trackers.track(entryId).play(seconds * 1000, Date.now()),
  onProgress: (entryId: string, seconds: number, full: boolean) => {
    const lengthMs = lengthOf(entryId);
    trackers.track(entryId).progress(seconds * 1000, lengthMs ?? 0, Date.now(), lengthMs, full);
  },
  onSeek: (entryId: string, seconds: number) =>
    trackers.track(entryId).seek(seconds * 1000, Date.now()),
  onPause: (entryId: string) => trackers.track(entryId).pause(),
});

export function Feed({
  feedKey,
  view,
  entryIds,
  first,
  genres,
  offersFit,
  workedOutAt,
  notice,
  access: accessBefore,
  listenerName,
}: {
  feedKey: string;
  view: FeedAddress;
  entryIds: readonly string[];
  first: readonly FeedTrack[];
  genres: readonly { genre: Genre; tracks: number }[];
  /** Enough tracks say their tempo and key for a filter. */
  offersFit: boolean;
  /** When the Top 10 was worked out. */
  workedOutAt: Date | null;
  /** Something to know before the first track, such as that the one asked for has left. */
  notice: string | null;
  /** Whether full tracks were open to this listener when the page was made. */
  access: FullTrackAccess;
  /** Their own name, which the player shows them. */
  listenerName: string;
}) {
  const t = useTranslations("pool.feed");
  const id = useId();
  const { items, need, failed, put, change, refresh } = useFeedList({
    feedKey,
    entryIds,
    first,
    load,
  });
  const scroller = useRef<HTMLDivElement>(null);
  /** The place that a press is scrolling to. Until it is there, the next press counts from it. */
  const goal = useRef<number | null>(null);
  const [place, setPlace] = useState(0);
  const at = Math.min(place, items.length);
  const [moving, setMoving] = useState(false);
  const [swiped, setSwiped] = useState(false);
  const [lapped, setLapped] = useState<string | null>(null);
  const [sheet, setSheet] = useState<{
    what: "artist" | "more" | "numbers" | "chat" | "full" | "download";
    entryId: string;
  } | null>(null);
  const [taken, setTaken] = useState<{ track: LoadedTrack; failed: boolean } | null>(null);
  const [access, setAccess] = useState(accessBefore);
  const downloads = useDownloads("pool");
  /** The track that "Undo" brings back, until the feed stands at it. */
  const back = useRef<string | null>(null);
  const sound = useSoundState();
  const trackers = usePoolTrackers();
  useAhead(need, at);

  const current = items[at]?.track ?? null;
  const next = items[at + 1]?.track ?? null;
  const over = useIsOver(current?.endsAt ?? null);
  const heard = over ? null : current;
  const front = heard !== null && sound.entryId === heard.entryId;

  const trackOf = (entryId: string) => items.find((item) => item.entryId === entryId)?.track;
  useSoundEvents({
    ...listening(trackers, (entryId) => trackOf(entryId)?.durationMs ?? null),
    onLap: setLapped,
    onEnd: (entryId) => {
      trackers.track(entryId).finish();
      go(at + 1);
    },
    onRefused: async (entryId) => {
      if (!(await renew(entryId))) void explain(entryId);
    },
    onStale: (entryId) => void renew(entryId),
  });

  // The track you see is the one you hear: it starts when the feed stands still.
  const choose = useEffectEvent(() => {
    theSound().select(heard, next);
    trackers.standAt(heard?.entryId ?? null);
  });
  const [heardId, nextId] = [heard?.entryId, next?.entryId];
  useEffect(() => {
    if (!moving) choose();
  }, [moving, heardId, nextId]);

  // A page Next.js kept, or a phone that was turned, shows the same track again.
  const stand = useEffectEvent(() => {
    const box = scroller.current;
    // Or the one that a press is scrolling to, which this would stop half-way.
    if (box) box.scrollTop = (goal.current ?? at) * box.clientHeight;
  });
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box) return;
    let height = 0;
    const observer = new ResizeObserver(() => {
      if (box.clientHeight === height) return;
      height = box.clientHeight;
      stand();
    });
    observer.observe(box);
    // The arrow keys belong to the feed from the start, without a ring around the whole screen.
    box.focus({ preventScroll: true, focusVisible: false });
    return () => observer.disconnect();
  }, []);

  // What had the focus may be gone with its track, or off at the end: the keys stay with the feed.
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (focused === document.body || focused?.closest("[inert], :disabled")) {
      scroller.current?.focus({ preventScroll: true });
    }
  }, [at, heardId]);

  // Nobody has to press again for what they were waiting for.
  const onLine = useEffectEvent(() => {
    theSound().online();
    void need(at);
  });
  useEffect(() => {
    const back = () => onLine();
    window.addEventListener("online", back);
    return () => window.removeEventListener("online", back);
  }, []);

  const still = useRef<ReturnType<typeof setTimeout> | null>(null);
  const standStill = () => {
    clearTimeout(still.current ?? undefined);
    goal.current = null;
    setMoving(false);
  };
  const standStillIn = (ms: number) => {
    clearTimeout(still.current ?? undefined);
    still.current = setTimeout(standStill, ms);
  };
  // Next.js keeps the page as it is, and it must not come back in the middle of a swipe.
  const leave = useEffectEvent(standStill);
  useEffect(() => () => leave(), []);
  const onScroll = () => {
    const box = scroller.current;
    if (!box || box.clientHeight === 0) return;
    const now = Math.min(items.length, Math.max(0, Math.round(box.scrollTop / box.clientHeight)));
    if (now !== at) {
      setPlace(now);
      setMoving(true);
      setSwiped(true);
      setLapped(null);
      theSound().quiet();
    }
    standStillIn(STILL_MS);
  };
  const go = (to: number) => {
    const box = scroller.current;
    if (!box || to < 0 || to > items.length) return;
    if (document.hidden) {
      // A locked phone draws nothing, so no scrolling would say that the feed stands elsewhere.
      box.scrollTop = to * box.clientHeight;
      setPlace(to);
      standStill();
      setLapped(null);
      return;
    }
    goal.current = to;
    standStillIn(BEGIN_MS);
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    box.scrollTo({ top: to * box.clientHeight, behavior: calm ? "auto" : "smooth" });
  };
  const move = (by: 1 | -1) => go((goal.current ?? at) + by);

  const hear = (full: boolean) => {
    if (heard === null) return;
    setLapped(null);
    const { entryId } = heard;
    if (!full || access.state === "open") theSound().hear(full);
    else if (access.state === "promise") setSheet({ what: "full", entryId });
    else void askAgain(entryId);
  };
  // An answer from the server may come when somebody has swiped on.
  const isStillAt = (entryId: string) => theSound().state().entryId === entryId;
  /** Asks for the track again after its sound did not come. True when it has another file, which is loading. */
  const renew = async (entryId: string): Promise<boolean> => {
    const track = await refresh(entryId);
    return track !== null && isStillAt(entryId) && theSound().renew(track);
  };
  /** What stands before the full track now, and says so. Null when nobody could tell. */
  const look = async (entryId: string): Promise<FullTrackAccess["state"] | null> => {
    const now = await fullTrackAccessAction(entryId).catch(() => null);
    if (now === null) return null;
    setAccess(now);
    if (now.state !== "open" && isStillAt(entryId)) setSheet({ what: "full", entryId });
    return now.state;
  };
  // The time they had to wait for may have come since the page was made.
  const askAgain = async (entryId: string) => {
    const state = await look(entryId);
    if (!isStillAt(entryId)) return;
    if (state === "open") theSound().hear(true);
    // Without a connection, what the page knew.
    else if (state === null) setSheet({ what: "full", entryId });
  };
  // Refused halfway, or on a page that is older than the limit: the short goes
  // on. Without a connection everything stays, and Play goes on from there.
  const explain = async (entryId: string) => {
    const state = await look(entryId);
    if (state !== null && state !== "open" && isStillAt(entryId)) theSound().hear(false);
  };

  const hide = async (track: LoadedTrack) => {
    setSheet(null);
    put(track.entryId, null);
    setTaken({ track, failed: false });
    if (await hideTrackAction(track.entryId).catch(() => false)) return;
    put(track.entryId, track);
    setTaken({ track, failed: true });
  };
  const keep = async (entryId: string, on: boolean): Promise<boolean> => {
    const saved = await keepTrackAction(entryId, on).catch(() => false);
    if (saved) change(entryId, (track) => ({ ...track, kept: on }));
    return saved;
  };
  const undo = async ({ track }: { track: LoadedTrack }) => {
    setTaken(null);
    if (await showAgainAction(track.entryId).catch(() => false)) {
      back.current = track.entryId;
      put(track.entryId, track);
    } else setTaken({ track, failed: true });
  };
  // By itself, a browser stays at the track it shows, and the one that comes back is above it.
  useLayoutEffect(() => {
    const box = scroller.current;
    const index = items.findIndex((item) => item.entryId === back.current);
    if (!box || index < 0) return;
    back.current = null;
    box.scrollTop = index * box.clientHeight;
  }, [items]);
  useEffect(() => {
    if (taken === null) return;
    const timer = setTimeout(() => setTaken(null), SAID_MS);
    return () => clearTimeout(timer);
  }, [taken]);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    // React also brings here what somebody types in a sheet over the feed.
    if (!(event.target instanceof Node && event.currentTarget.contains(event.target))) return;
    const onButton = event.target instanceof Element && event.target.closest("button, a, summary");
    // A key that is held down goes on from the track on the screen, or it would run through the feed.
    const step = (by: 1 | -1) => (event.repeat ? go(at + by) : move(by));
    const keys: Record<string, () => void> = {
      ArrowDown: () => step(1),
      PageDown: () => step(1),
      ArrowUp: () => step(-1),
      PageUp: () => step(-1),
      Home: () => go(0),
      ...(onButton ? {} : { " ": () => theSound().toggle() }),
      f: () => hear(!sound.full),
    };
    const press = keys[event.key];
    if (!press) return;
    event.preventDefault();
    press();
  };

  const inSheet = sheet === null ? null : (trackOf(sheet.entryId) ?? null);
  const closeSheet = () => setSheet(null);
  const openDownload = (entryId: string) => {
    // The first day may be over since the page was made. The server looks again anyway.
    if (access.state === "new_account" && access.until <= new Date()) setAccess({ state: "open" });
    // What started before is over, and the window begins anew. What failed says why there.
    if (hasStarted(downloads.steps.get(entryId))) downloads.forget(entryId);
    setSheet({ what: "download", entryId });
  };
  const answerAsk = (entryId: string, state: "asked" | "open", waited: boolean) => {
    change(entryId, (track) =>
      track.download ? { ...track, download: { ...track.download, state } } : track,
    );
    if (state !== "open" || !waited) return;
    // No question needed any more: from "More" straight to the download.
    setSheet((shown) =>
      shown?.what === "more" && shown.entryId === entryId ? { what: "download", entryId } : shown,
    );
  };
  // A download that ended after its window was closed would do so without a word.
  const behind = items.flatMap(({ entryId, track }) => {
    const step = downloads.steps.get(entryId);
    const isSeen = sheet?.what === "download" && sheet.entryId === entryId;
    return track !== null && !isSeen && step !== undefined ? [{ track, step }] : [];
  });
  const making = behind.flatMap(({ track, step }) => {
    const copy = copyInMaking(step);
    return copy ? [{ track, progress: copy.preparing }] : [];
  });
  const unseen = behind.flatMap(({ track, step }) =>
    copyInMaking(step) ? [] : [{ track, started: hasStarted(step) }],
  );
  const lost = unseen.find(({ started }) => !started)?.track;
  // It waits while something else is said there.
  const came = taken || lost ? undefined : unseen.find(({ started }) => started)?.track;
  const forgetDownload = useEffectEvent(downloads.forget);
  const cameId = came?.entryId;
  useEffect(() => {
    if (cameId === undefined) return;
    const timer = setTimeout(() => forgetDownload(cameId), SAID_MS);
    return () => clearTimeout(timer);
  }, [cameId]);
  const stepButton = (by: 1 | -1, name: "previous" | "next", icon: "up" | "down"): ReactNode => (
    <button
      type="button"
      aria-label={t(name)}
      disabled={at + by < 0 || at + by > items.length}
      onClick={() => move(by)}
      className="grid size-13 place-items-center border border-foreground/20 bg-background/80 hover:text-primary-ink focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-40"
    >
      <PixelIcon name={icon} className="size-5" />
    </button>
  );

  return (
    <section
      aria-label={t("label")}
      className={cn(styles.feed, "[container:feed/size]")}
      onKeyDown={onKeyDown}
    >
      <FeedTop view={view} genres={genres} offersFit={offersFit} />
      <div
        ref={scroller}
        role="feed"
        aria-label={t("label")}
        aria-busy={current === null && at < items.length}
        tabIndex={0}
        onScroll={onScroll}
        className={cn(
          styles.scroller,
          "focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset",
        )}
      >
        {items.map((item, index) => {
          const { entryId, track } = item;
          const here = index === at;
          const loud = here && front;
          return (
            <article
              key={entryId}
              className={styles.place}
              aria-labelledby={track ? `${id}-${entryId}` : undefined}
              aria-posinset={index + 1}
              aria-setsize={items.length}
              // Only the track on the screen: the keyboard must not walk into the next one.
              inert={!here}
            >
              {Math.abs(index - at) > DRAWN ? null : track === null ? (
                <div className="grid size-full place-content-center justify-items-center gap-4 p-7 text-center">
                  <p role="status">{t(failed ? "waitFailed" : "wait")}</p>
                  {failed ? (
                    <Button type="button" variant="outline" onClick={() => void need(at)}>
                      {t("retry")}
                    </Button>
                  ) : null}
                </div>
              ) : (
                <Slide
                  track={track}
                  headingId={`${id}-${entryId}`}
                  place={view.order === "top" ? index + 1 : null}
                  over={here && over}
                  sound={{
                    playing: loud && sound.playing,
                    waiting: loud && sound.waiting,
                    full: loud ? sound.full : false,
                    silent: !sound.started,
                    failed: loud && sound.failed,
                    lapped: lapped === entryId,
                  }}
                  hint={loud && sound.playing && !swiped && items.length > 1}
                  listenerName={listenerName}
                  onHear={hear}
                  onArtist={() => setSheet({ what: "artist", entryId })}
                  onChat={() => setSheet({ what: "chat", entryId })}
                  onDownload={() => openDownload(entryId)}
                  onMore={() => setSheet({ what: "more", entryId })}
                  onNumbers={() => setSheet({ what: "numbers", entryId })}
                />
              )}
            </article>
          );
        })}
        <article className={styles.place} aria-labelledby={`${id}-end`} inert={at < items.length}>
          <End
            headingId={`${id}-end`}
            view={view}
            empty={items.length === 0}
            workedOutAt={workedOutAt}
            onAgain={() => go(0)}
          />
        </article>
      </div>
      <div
        className={cn(
          styles.steps,
          "sr-only end-7 top-1/2 z-10 grid gap-3 focus-within:not-sr-only focus-within:absolute @3xl/feed:not-sr-only @3xl/feed:absolute @3xl/feed:-translate-y-1/2",
        )}
      >
        {stepButton(-1, "previous", "up")}
        {stepButton(1, "next", "down")}
      </div>
      <div className="pointer-events-none absolute inset-x-4 top-14 z-20 flex flex-col items-center gap-2">
        <div
          role="status"
          className="pointer-events-auto flex w-fit max-w-md items-center gap-4 bg-foreground px-4 text-sm text-background empty:hidden"
        >
          {taken ? (
            <>
              <span className="py-3 wrap-anywhere">
                {taken.failed ? t("hideFailed") : t("hidden", { track: taken.track.title })}
              </span>
              {taken.failed ? null : (
                <button
                  type="button"
                  onClick={() => void undo(taken)}
                  className="min-h-11 font-pixel underline underline-offset-4 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  {t("undo")}
                </button>
              )}
            </>
          ) : lost ? (
            <>
              <span className="py-3 wrap-anywhere">
                {t("download.lost", { track: lost.title })}
              </span>
              <button
                type="button"
                onClick={() => openDownload(lost.entryId)}
                className="min-h-11 font-pixel underline underline-offset-4 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                {t("download.why")}
              </button>
              <button
                type="button"
                onClick={() => downloads.forget(lost.entryId)}
                className="min-h-11 font-pixel underline underline-offset-4 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                {t("download.dismiss")}
              </button>
            </>
          ) : came ? (
            <span className="py-3 wrap-anywhere">{t("download.came", { track: came.title })}</span>
          ) : notice && !swiped ? (
            <span className="py-3">{notice}</span>
          ) : null}
        </div>
        {making.map(({ track, progress }) => (
          <CopyLine
            key={track.entryId}
            title={track.title}
            progress={progress}
            onOpen={() => openDownload(track.entryId)}
          />
        ))}
      </div>
      {heard && front && sound.started ? (
        <LockScreen
          track={heard}
          full={sound.full}
          playing={sound.playing}
          previous={at > 0 ? () => move(-1) : null}
          next={at < items.length - 1 ? () => move(1) : null}
        />
      ) : null}
      {inSheet ? (
        <>
          {sheet?.what === "artist" ? (
            <ArtistSheet
              key={`artist-${inSheet.entryId}`}
              entryId={inSheet.entryId}
              name={inSheet.artist ?? ""}
              onClose={closeSheet}
            />
          ) : null}
          <MoreSheet
            key={inSheet.entryId}
            track={inSheet}
            open={sheet?.what === "more"}
            onClose={closeSheet}
            // The Top 10 is the same for everybody (ADR-0008), so nothing can leave it for one listener.
            onHide={view.order === "top" ? null : () => void hide(inSheet)}
            onKeep={(on) => keep(inSheet.entryId, on)}
            listenerName={listenerName}
            onAnswer={(state, waited) => answerAsk(inSheet.entryId, state, waited)}
            onDownload={() => openDownload(inSheet.entryId)}
            onReported={() => change(inSheet.entryId, (track) => ({ ...track, reported: true }))}
          />
          {inSheet.download?.state === "open" ? (
            <DownloadSheet
              key={`download-${inSheet.entryId}`}
              title={inSheet.title}
              offer={inSheet.download}
              listenerName={listenerName}
              access={access}
              step={downloads.steps.get(inSheet.entryId)}
              onStart={() => void downloads.start(inSheet.entryId)}
              open={sheet?.what === "download"}
              onClose={() => {
                downloads.forget(inSheet.entryId);
                closeSheet();
              }}
              onAgreed={() => {
                setAccess({ state: "open" });
                downloads.forget(inSheet.entryId);
              }}
            />
          ) : null}
          <FullTrackSheet
            access={access}
            open={sheet?.what === "full"}
            onClose={closeSheet}
            onAgreed={() => {
              setAccess({ state: "open" });
              // Another window may be open by now.
              setSheet((shown) => (shown?.what === "full" ? null : shown));
              if (isStillAt(inSheet.entryId)) theSound().hear(true);
            }}
          />
          {inSheet.own ? null : (
            <ChatSheet
              entryId={inSheet.entryId}
              open={sheet?.what === "chat"}
              onOpenChange={(open) => (open ? null : closeSheet())}
            />
          )}
          {inSheet.own ? (
            <FeedSheet
              open={sheet?.what === "numbers"}
              onClose={closeSheet}
              title={t("numbers.title", { track: inSheet.title })}
            >
              <OwnNumbers numbers={inSheet.own} />
            </FeedSheet>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

/** After the last track, or in place of the first when there is none. */
function End({
  headingId,
  view,
  empty,
  workedOutAt,
  onAgain,
}: {
  headingId: string;
  view: FeedAddress;
  empty: boolean;
  workedOutAt: Date | null;
  onAgain: () => void;
}) {
  const t = useTranslations("pool.feed.end");
  const tChart = useTranslations("pool.chart");
  const tForYou = useTranslations("pool.forYou");
  const tBrowse = useTranslations("pool.browse");
  const tGenres = useTranslations("genres");
  const top = view.order === "top";
  const fit = top ? null : view.fit;
  return (
    <div className="flex size-full flex-col items-center justify-center gap-4 overflow-y-auto p-7 pt-16 text-center">
      <h2 id={headingId} className="font-pixel text-2xl @3xl/feed:text-3xl">
        {empty
          ? fit
            ? t("fitNone")
            : (top ? tChart : tBrowse)("none")
          : top
            ? t("topTitle")
            : fit
              ? t("titleFit")
              : view.genre
                ? t("titleGenre", { genre: tGenres(view.genre) })
                : t("title")}
      </h2>
      {empty || top ? null : <p className="max-w-sm text-muted-foreground">{t("text")}</p>}
      {fit ? (
        <Link
          href={addressOf({ ...view, fit: null })}
          className={buttonVariants({ variant: "outline" })}
        >
          {t("fitClear")}
        </Link>
      ) : null}
      {empty ? null : (
        <Button type="button" onClick={onAgain}>
          {t("again")}
        </Button>
      )}
      {top ? (
        <div className="flex max-w-xl flex-col gap-3 text-start">
          {workedOutAt ? (
            <p className="text-sm text-muted-foreground">
              {tChart.rich("workedOut", { date: () => <DeviceTime at={workedOutAt} /> })}
            </p>
          ) : null}
          <Disclosure heading={<h3 className="font-pixel text-base">{tChart("how")}</h3>}>
            <ChartRules />
          </Disclosure>
        </div>
      ) : null}
      {view.order === "forYou" && !empty ? (
        <div className="max-w-xl text-start">
          <Disclosure heading={<h3 className="font-pixel text-base">{tForYou("how")}</h3>}>
            <ForYouRules />
          </Disclosure>
        </div>
      ) : null}
    </div>
  );
}
