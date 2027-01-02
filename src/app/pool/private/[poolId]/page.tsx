import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";
import { requirePrivatePools } from "@/server/auth/session";
import { signListenSession } from "@/server/crypto/listening";
import { formatPlayTime } from "@/server/domain/audio";
import { privatePoolRights } from "@/server/domain/private-pool";
import { trackName } from "@/server/domain/tracks";
import { privatePoolTracks, type PrivatePoolTrack } from "@/server/services/private-pool-tracks";
import { ListPager } from "@/components/list-pager";
import { OwnList } from "../../own-list";
import { PoolHead } from "../pool-head";
import { poolOf } from "../pool-of";
import { SeenTracks } from "./seen-tracks";
import { TrackList, type PoolRow } from "./track-list";

/** What is in a private pool: played where it is, like the promos that somebody was sent. */
export default async function PrivatePoolPage({
  params,
  searchParams,
}: PageProps<"/pool/private/[poolId]">) {
  const { user, profile, membership } = await requirePrivatePools();
  const [pool, query, t] = await Promise.all([
    poolOf(user.id, params),
    searchParams,
    getTranslations("pool.private"),
  ]);
  const { addTracks, takeOutTracks } = privatePoolRights(pool.role, pool.adders);
  const { tracks, window } = await privatePoolTracks(user.id, pool.id, Number(query.page ?? 1));
  const [newest] = tracks;
  // Not any more once it is taken out again, with the same address.
  const isIn = tracks.some(({ trackId }) => trackId === query.added);
  const told = query.joined === "1" ? "joined" : isIn ? "added" : null;
  return (
    <>
      <PoolHead pool={pool} part="tracks" />
      {told ? (
        <p role="status" className="max-w-xl text-success">
          {t(told)}
        </p>
      ) : null}
      {/* Only an artist has tracks of their own. */}
      {membership && addTracks ? (
        <Link
          href={`/pool/private/${pool.id}/add`}
          className={buttonVariants({ size: "lg", className: "self-start" })}
        >
          {t("add.button")}
        </Link>
      ) : null}
      <OwnList id="tracks" title={t("tabs.tracks")}>
        {window.total === 0 ? (
          <p className="text-muted-foreground">{t("noTracks")}</p>
        ) : (
          <TrackList
            // Another page is another list: nothing plays on without its row.
            key={window.page}
            poolId={pool.id}
            sessionId={signListenSession(user.id, new Date())}
            listenerName={profile.publicName}
            rows={tracks.map((track) => rowOf(pool.id, track, takeOutTracks))}
          />
        )}
        {newest && window.page === 1 ? (
          <SeenTracks poolId={pool.id} newestId={newest.placeId} />
        ) : null}
        <ListPager window={window} hrefFor={(page) => `/pool/private/${pool.id}?page=${page}`} />
      </OwnList>
    </>
  );
}

function rowOf(poolId: string, track: PrivatePoolTrack, takesOutAny: boolean): PoolRow {
  const { placeId, durationMs, sound, peaks, hasArtwork, isYours } = track;
  const files = `/pool/private/${poolId}/tracks/${placeId}`;
  return {
    placeId,
    name: trackName(track),
    artist: track.artist,
    bpm: track.bpm,
    about: [track.musicalKey, track.genre, durationMs === null ? null : formatPlayTime(durationMs)],
    artworkSrc: hasArtwork ? `${files}/artwork` : null,
    player: {
      kind: "audio",
      src: `${files}/audio?${new URLSearchParams({ v: sound })}`,
      peaks: peaks && [...peaks],
      durationMs,
    },
    own: track.trackId === null ? null : { id: track.trackId, listeners: track.listeners ?? 0 },
    canTakeOut: isYours || takesOutAny,
    isNew: track.isNew,
    takesMessages: track.takesMessages,
    download: track.download,
    likedByYou: track.likedByYou,
    likedBy: track.likedBy,
  };
}
