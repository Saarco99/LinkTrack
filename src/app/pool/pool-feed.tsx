import { getTranslations } from "next-intl/server";
import { signListenSession } from "@/server/crypto/listening";
import { FEED_BATCH } from "@/server/domain/pool-feed";
import { listPoolGenres } from "@/server/services/pool";
import { feedOrder, feedTracks, offersFit } from "@/server/services/pool-feed";
import { readFullTrackAccess } from "@/server/services/pool-sound";
import { Feed } from "./feed/feed";
import type { FeedAddress } from "./feed/feed-address";
import { PoolVisit } from "./pool-visit";

export interface PoolView extends FeedAddress {
  /** One track, from the listener's own list or a link: the feed opens at it. */
  track: string | null;
}

/** What is in the pool now, one track per screen. Only for a listener whom the page checked. */
export async function PoolFeed({
  view,
  userId,
  listenerName,
}: {
  view: PoolView;
  userId: string;
  listenerName: string;
}) {
  // Before anything is read: an answer that is older than this is in it.
  const now = new Date();
  const [t, genres, hasFit, { entryIds: order, workedOutAt }, access] = await Promise.all([
    getTranslations("pool"),
    listPoolGenres(),
    offersFit(),
    feedOrder(userId, {
      order: view.order,
      genres: view.genre ? [view.genre] : null,
      fit: view.fit,
    }),
    readFullTrackAccess(userId),
  ]);
  const wanted = view.track ? await feedTracks(userId, [view.track]) : [];
  const asked = wanted.map((track) => track.entryId);
  const entryIds = [...asked, ...order.filter((entryId) => !asked.includes(entryId))];
  const first = await feedTracks(userId, entryIds.slice(0, FEED_BATCH));
  // In the Top 10 every track has its place, so another list is another feed.
  const feedKey = JSON.stringify(view.order === "top" ? { ...view, entryIds } : view);
  return (
    <PoolVisit
      sessionId={signListenSession(userId, now)}
      day={now.toISOString().slice(0, 10)}
      asOf={now.getTime()}
    >
      <Feed
        key={feedKey}
        feedKey={feedKey}
        view={view}
        entryIds={entryIds}
        first={first}
        genres={genres}
        offersFit={hasFit}
        workedOutAt={workedOutAt}
        access={access ?? { state: "promise" }}
        listenerName={listenerName}
        notice={
          entryIds.length === 0 && genres.length === 0
            ? t("empty")
            : view.track && asked.length === 0
              ? t("mine.left")
              : null
        }
      />
    </PoolVisit>
  );
}
