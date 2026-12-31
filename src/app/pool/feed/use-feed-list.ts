"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FEED_BATCH } from "@/server/domain/pool-feed";
import type { FeedTrack } from "@/server/services/pool-feed";

export type LoadedTrack = FeedTrack & {
  /** The moment it leaves the pool, by this device's clock. */
  endsAt: number;
  /** The page was read again without it, so it is asked for once more. */
  old?: boolean;
};

/** One place in the feed; `track` comes when somebody gets near it. */
export interface FeedItem {
  entryId: string;
  track: LoadedTrack | null;
}

interface Known {
  key: string;
  /** The answer of the server that was looked at last. */
  read: readonly string[];
  entryIds: readonly string[];
  /** Null: it has left the pool, or this listener took it out. */
  tracks: ReadonlyMap<string, LoadedTrack | null>;
}

/** How many places ahead a track has to be there. */
const AHEAD = 4;

const withAnswer = (
  before: Known["tracks"],
  asked: readonly string[],
  answer: readonly FeedTrack[],
): Known["tracks"] => {
  const after = new Map(before);
  for (const entryId of asked) after.set(entryId, null);
  const now = Date.now();
  for (const track of answer) after.set(track.entryId, { ...track, endsAt: now + track.msLeft });
  return after;
};

/**
 * The page was read again: likes may have been taken back in the meantime, and
 * there may be more tracks, new ones or those that "Show them again" in the
 * settings brought back. They come last.
 */
const readAgain = (before: Known, read: readonly string[], first: readonly FeedTrack[]): Known => {
  const has = (entryId: string) =>
    before.entryIds.includes(entryId) && before.tracks.get(entryId) !== null;
  const more = read.filter((entryId) => !has(entryId));
  const tracks = new Map(before.tracks);
  for (const entryId of more) tracks.delete(entryId);
  for (const [entryId, track] of tracks) {
    if (track !== null) tracks.set(entryId, { ...track, old: true });
  }
  return {
    ...before,
    read,
    entryIds: [...before.entryIds.filter((entryId) => !more.includes(entryId)), ...more],
    tracks: withAnswer(tracks, [], first),
  };
};

/** Nothing of it is here, or not the newest. */
const isMissing = ({ track }: FeedItem) => track === null || track.old === true;

/**
 * The tracks of a feed. Its order is known from the start, and the tracks come
 * a few at a time. `key` names the feed: the same one read again moves nothing
 * under somebody who is in the middle of it.
 */
export function useFeedList({
  feedKey,
  entryIds,
  first,
  load,
}: {
  feedKey: string;
  entryIds: readonly string[];
  /** The answer for the first `FEED_BATCH` of them. */
  first: readonly FeedTrack[];
  load: (entryIds: string[]) => Promise<FeedTrack[]>;
}) {
  const begin = (): Known => ({
    key: feedKey,
    read: entryIds,
    entryIds,
    tracks: withAnswer(new Map(), entryIds.slice(0, FEED_BATCH), first),
  });
  const [known, setKnown] = useState(begin);
  if (known.key !== feedKey) setKnown(begin());
  else if (known.read !== entryIds) setKnown(readAgain(known, entryIds, first));
  const [failed, setFailed] = useState(false);
  const asking = useRef(false);

  const items = useMemo<FeedItem[]>(
    () =>
      known.entryIds
        .filter((entryId) => known.tracks.get(entryId) !== null)
        .map((entryId) => ({ entryId, track: known.tracks.get(entryId) ?? null })),
    [known],
  );

  const need = useCallback(
    async (at: number) => {
      if (asking.current) return;
      const from = items.findIndex((item, index) => index >= at && isMissing(item));
      if (from < 0 || from > at + AHEAD) return;
      const asked = items
        .slice(from)
        .filter(isMissing)
        .slice(0, FEED_BATCH)
        .map((item) => item.entryId);
      asking.current = true;
      try {
        const answer = await load(asked);
        setFailed(false);
        setKnown((now) =>
          now.key === known.key ? { ...now, tracks: withAnswer(now.tracks, asked, answer) } : now,
        );
      } catch {
        setFailed(true);
      } finally {
        asking.current = false;
      }
    },
    [items, known.key, load],
  );

  /** Asks for one track again. Null when nothing came; one that has left stays where it is. */
  const refresh = useCallback(
    async (entryId: string) => {
      const answer = await load([entryId]).catch(() => []);
      const track = answer[0];
      if (!track) return null;
      setKnown((now) =>
        // Taken out meanwhile, it stays out.
        now.key === known.key && now.tracks.get(entryId) !== null
          ? { ...now, tracks: withAnswer(now.tracks, [entryId], answer) }
          : now,
      );
      return track;
    },
    [known.key, load],
  );

  /** Takes a track out of the feed, or puts it back where it was. */
  const put = useCallback((entryId: string, track: LoadedTrack | null) => {
    setKnown((now) => ({ ...now, tracks: new Map(now.tracks).set(entryId, track) }));
  }, []);

  /** Changes a track that is here. A late answer never brings one back that has gone. */
  const change = useCallback((entryId: string, update: (track: LoadedTrack) => LoadedTrack) => {
    setKnown((now) => {
      const track = now.tracks.get(entryId);
      return track ? { ...now, tracks: new Map(now.tracks).set(entryId, update(track)) } : now;
    });
  }, []);

  return { items, need, failed, put, change, refresh };
}

/** Asks for the next tracks as somebody gets near them. */
export function useAhead(need: (at: number) => Promise<void>, at: number): void {
  useEffect(() => {
    void need(at);
  }, [need, at]);
}
