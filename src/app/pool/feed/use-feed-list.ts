"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FEED_BATCH } from "@/server/domain/pool-feed";
import type { FeedTrack } from "@/server/services/pool-feed";

/** With the moment it leaves the pool, by this device's clock. */
export type LoadedTrack = FeedTrack & { endsAt: number };

/** One place in the feed; `track` comes when somebody gets near it. */
export interface FeedItem {
  entryId: string;
  track: LoadedTrack | null;
}

interface Known {
  key: string;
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
 * The tracks of a feed. Its order is known from the start, and the tracks come
 * a few at a time. `key` names the feed: the same one read again changes
 * nothing under somebody who is in the middle of it.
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
    entryIds,
    tracks: withAnswer(new Map(), entryIds.slice(0, FEED_BATCH), first),
  });
  const [known, setKnown] = useState(begin);
  if (known.key !== feedKey) setKnown(begin());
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
      const from = items.findIndex((item, index) => index >= at && item.track === null);
      if (from < 0 || from > at + AHEAD) return;
      const asked = items
        .slice(from)
        .filter((item) => item.track === null)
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

  /** Takes a track out of the feed, or puts it back where it was. */
  const put = useCallback((entryId: string, track: LoadedTrack | null) => {
    setKnown((now) => ({ ...now, tracks: new Map(now.tracks).set(entryId, track) }));
  }, []);

  return { items, need, failed, put };
}

/** Asks for the next tracks as somebody gets near them. */
export function useAhead(need: (at: number) => Promise<void>, at: number): void {
  useEffect(() => {
    void need(at);
  }, [need, at]);
}
