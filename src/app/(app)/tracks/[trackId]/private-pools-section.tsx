import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { OwnList, TakeBack } from "@/app/pool/own-list";
import { DeviceTime } from "@/components/device-time";
import { Disclosure } from "@/components/disclosure";
import { buttonVariants } from "@/components/ui/button";
import { formatPlayTime } from "@/server/domain/audio";
import { privatePoolRights } from "@/server/domain/private-pool";
import { listPrivatePools } from "@/server/repositories/private-pool-access";
import {
  downloadersOfPrivateTrack,
  type PrivateDownloader,
} from "@/server/services/private-pool-downloads";
import {
  listenersOfPrivateTrack,
  type PlaceOfTrack,
  type PrivateTrackListener,
} from "@/server/services/private-pool-tracks";
import { PrivateDownloadsForm } from "./private-downloads-form";
import { savePrivateDownloadsAction, takeOutOfPrivatePoolAction } from "./private-pool-actions";

/**
 * The private pools of a track on its own page (ADR-0012): a place in one has
 * no end, so this is where an artist finds it again. Nothing is here for
 * somebody without private pools, unless the track is or was in one.
 */
export async function PrivatePoolsSection({
  workspaceId,
  userId,
  trackId,
  places,
  archived,
  marksOn,
}: {
  workspaceId: string;
  userId: string;
  trackId: string;
  places: PlaceOfTrack[];
  archived: boolean;
  /** This server can put a mark into a copy. */
  marksOn: boolean;
}) {
  const [t, tDownloads, pools, listeners, downloaders] = await Promise.all([
    getTranslations("tracks.privatePools"),
    getTranslations("tracks.pool.downloads"),
    listPrivatePools(userId),
    listenersOfPrivateTrack(workspaceId, trackId),
    downloadersOfPrivateTrack(workspaceId, trackId),
  ]);
  const canOpen = new Set(pools.map(({ id }) => id));
  const isIn = new Set(places.map(({ poolId }) => poolId));
  const others = archived
    ? []
    : pools.filter(
        ({ id, role, adders }) => privatePoolRights(role, adders).addTracks && !isIn.has(id),
      );
  const was = listeners.length + downloaders.length;
  if (places.length + others.length + was === 0) return null;
  return (
    <section aria-labelledby="private-pools">
      <Disclosure
        heading={
          <h2 id="private-pools" className="font-pixel text-xl">
            {t("title")}
          </h2>
        }
        note={t("note", { pools: places.length })}
        defaultOpen={places.length > 0}
      >
        <div className="flex flex-col gap-6">
          <OwnList id="in-private-pools" title={t("in")} isInner>
            {places.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("none")}</p>
            ) : (
              <ul className="flex flex-col divide-y border-y">
                {places.map((place) => (
                  <Place
                    key={place.poolId}
                    trackId={trackId}
                    place={place}
                    canOpen={canOpen.has(place.poolId)}
                  />
                ))}
              </ul>
            )}
            {places.length > 0 ? (
              <p className="text-sm text-muted-foreground">
                {marksOn
                  ? `${tDownloads("marked")} ${tDownloads("uploadHint")}`
                  : tDownloads("unmarked")}
              </p>
            ) : null}
          </OwnList>
          {others.length > 0 ? (
            <div className="flex flex-col gap-3">
              <h3 className="font-pixel text-base">{t("add")}</h3>
              <ul className="flex flex-wrap gap-2">
                {others.map(({ id, name }) => (
                  <li key={id} className="max-w-full">
                    <Link
                      href={`/pool/private/${id}/add?${new URLSearchParams({ track: trackId })}`}
                      className={buttonVariants({ variant: "outline", className: "max-w-full" })}
                    >
                      <bdi className="truncate">{name}</bdi>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {places.length + was > 0 ? <Listeners listeners={listeners} /> : null}
          {downloaders.length > 0 ? <Downloaders downloaders={downloaders} /> : null}
        </div>
      </Disclosure>
    </section>
  );
}

async function Place({
  trackId,
  place: { poolId, name, people, addedAt, downloadFile },
  canOpen,
}: {
  trackId: string;
  place: PlaceOfTrack;
  /** They are still in that pool. */
  canOpen: boolean;
}) {
  const t = await getTranslations("tracks.privatePools");
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-4">
      <div className="min-w-0 flex-1 basis-48">
        <p className="wrap-anywhere">
          {canOpen ? (
            <Link
              href={`/pool/private/${poolId}`}
              className="tap-room underline underline-offset-4"
            >
              <bdi>{name}</bdi>
            </Link>
          ) : (
            <bdi>{name}</bdi>
          )}
        </p>
        <p className="text-sm text-muted-foreground">
          {t("people", { count: people })} · {t("since")} <DeviceTime at={addedAt} dayOnly />
        </p>
      </div>
      <TakeBack
        size="sm"
        action={takeOutOfPrivatePoolAction.bind(null, trackId, poolId)}
        label={t("takeOutLabel", { pool: name })}
        done={t("isOut", { pool: name })}
        question={t("takeOutQuestion", { pool: name })}
      >
        {t("takeOut")}
      </TakeBack>
      <PrivateDownloadsForm
        action={savePrivateDownloadsAction.bind(null, trackId, poolId)}
        poolId={poolId}
        label={t("downloads", { pool: name })}
        saveLabel={t("saveDownloads", { pool: name })}
        downloadFile={downloadFile}
      />
    </li>
  );
}

/** By name, as everybody read before they joined. */
async function Listeners({ listeners }: { listeners: PrivateTrackListener[] }) {
  const [t, tRoles] = await Promise.all([
    getTranslations("tracks.privatePools"),
    getTranslations("pool.roles"),
  ]);
  return (
    <div className="flex max-w-xl flex-col gap-3">
      <h3 className="font-pixel text-base">{t("listeners")}</h3>
      <p className="text-sm text-muted-foreground">
        {t(listeners.length > 0 ? "listenersNote" : "nobody")}
      </p>
      {listeners.length > 0 ? (
        <ul className="flex flex-col divide-y border-y">
          {listeners.map(({ name, work, depth, listenedMs, lastHeardAt }, index) => (
            // Two people can have the same name, and the list never changes its order here.
            <li key={index} className="flex flex-col gap-1 py-3">
              <p className="wrap-anywhere">
                <bdi>{name}</bdi>{" "}
                <span className="text-sm text-muted-foreground">{tRoles(work)}</span>
              </p>
              <p className="text-sm text-muted-foreground">
                {t("depth", { depth: String(depth) })} ·{" "}
                {t("time", { time: formatPlayTime(listenedMs) })} ·{" "}
                <DeviceTime at={lastHeardAt} dayOnly />
              </p>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** By name too, as they read before they press Download. */
async function Downloaders({ downloaders }: { downloaders: PrivateDownloader[] }) {
  const [t, tDownloads, tRoles] = await Promise.all([
    getTranslations("tracks.privatePools"),
    getTranslations("tracks.pool.downloads"),
    getTranslations("pool.roles"),
  ]);
  return (
    <div className="flex max-w-xl flex-col gap-3">
      <h3 className="font-pixel text-base">{tDownloads("downloaded")}</h3>
      <p className="text-sm text-muted-foreground">{t("downloadsNote")}</p>
      <ul className="flex flex-col divide-y border-y">
        {downloaders.map(({ name, work, times, lastAt }, index) => (
          // As in the list of who played it.
          <li key={index} className="flex flex-col gap-1 py-3">
            <p className="wrap-anywhere">
              <bdi>{name}</bdi>{" "}
              <span className="text-sm text-muted-foreground">{tRoles(work)}</span>
            </p>
            <p className="text-sm text-muted-foreground">
              {tDownloads.rich("times", {
                count: times,
                date: () => <DeviceTime at={lastAt} dayOnly />,
              })}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
