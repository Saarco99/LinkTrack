import Form from "next/form";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { FormField, SelectField } from "@/components/form-field";
import { OutNowLinks } from "@/components/listen/out-now-links";
import { ListPager } from "@/components/list-pager";
import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import { SmallCover } from "@/components/pool/small-cover";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { requireListener } from "@/server/auth/session";
import {
  MINE_LISTS,
  MINE_ORDERS,
  MINE_WORDS_MAX,
  mineAddress,
  readMineView,
  type MineView,
} from "@/server/domain/pool-mine";
import {
  hasHistory,
  HISTORY_READ,
  myTracks,
  type ShownTrack,
} from "@/server/services/pool-history";
import { clearHistoryAction, stopKeepingAction, takeBackLikesAction } from "../actions";
import { OwnList, TakeBack } from "../own-list";

export default async function MyTracksPage({ searchParams }: PageProps<"/pool/mine">) {
  // Before the title: it would tell of a pool that is off.
  await requireListener();
  const [t, tCommon] = await Promise.all([getTranslations("pool.mine"), getTranslations("common")]);
  return (
    <>
      <PageTitle tagline="poolMine">{t("title")}</PageTitle>
      <Suspense fallback={<PageLoading>{tCommon("loading")}</PageLoading>}>
        <MyTracks searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function MyTracks({ searchParams }: Pick<PageProps<"/pool/mine">, "searchParams">) {
  const [{ user, profile, open, inPrivatePools }, query] = await Promise.all([
    requireListener(),
    searchParams,
  ]);
  if (!profile) redirect("/pool");
  const view = readMineView(query);
  const { show, q } = view;
  const [t, { tracks, inList, window, isCut }, canClear] = await Promise.all([
    getTranslations("pool.mine"),
    myTracks(user.id, view),
    hasHistory(user.id),
  ]);
  return (
    <>
      <Lists view={view} />
      {/* Nothing to look through yet. */}
      {inList > 0 ? <Search view={view} /> : null}
      <OwnList
        // What was said about the list before is old news.
        key={show}
        id="tracks"
        title={t(`lists.${show}`)}
      >
        {inList === 0 ? (
          <p className="text-sm text-muted-foreground">{t(`none.${show}`)}</p>
        ) : q ? (
          <p role="status" className="text-sm wrap-anywhere text-muted-foreground">
            {t("found", { count: window.total, search: q })}
          </p>
        ) : null}
        {tracks.length > 0 ? (
          <ul className="flex flex-col divide-y border-y">
            {tracks.map((track) => (
              <Track key={track.entryId} track={track} canOpen={open} />
            ))}
          </ul>
        ) : null}
        <ListPager window={window} hrefFor={(page) => mineAddress({ ...view, page })} />
        {isCut ? (
          <p className="text-sm text-muted-foreground">{t("newest", { count: HISTORY_READ })}</p>
        ) : null}
      </OwnList>
      <OwnList id="history" title={t("clear.title")}>
        <p className="text-sm text-muted-foreground">{t(canClear ? "clear.text" : "clear.none")}</p>
        {inPrivatePools ? (
          <p className="text-sm text-muted-foreground">{t("clear.private")}</p>
        ) : null}
        {canClear ? (
          <TakeBack
            action={clearHistoryAction}
            done={t("clear.done")}
            question={t("clear.question")}
          >
            {t("clear.button")}
          </TakeBack>
        ) : null}
      </OwnList>
    </>
  );
}

/** All of them, or those with one thing in common. */
async function Lists({ view }: { view: MineView }) {
  const t = await getTranslations("pool.mine");
  return (
    <nav aria-label={t("which")} className="max-w-xl">
      <ul className="flex">
        {MINE_LISTS.map((list) => (
          <li key={list} className="min-w-0 flex-1">
            <Link
              href={mineAddress({ ...view, show: list, page: 1 })}
              aria-current={view.show === list ? "page" : undefined}
              className={cn(
                "flex min-h-11 items-center justify-center border-b-2 py-2 font-pixel focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                view.show === list
                  ? "border-primary-ink"
                  : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              {t(`tabs.${list}`)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

async function Search({ view }: { view: MineView }) {
  const t = await getTranslations("pool.mine.search");
  const { show, sort, q } = view;
  return (
    <Form
      action="/pool/mine"
      role="search"
      // So that the fields say what the address says, also after Back and "Show all".
      key={`${show} ${sort} ${q}`}
      className="flex max-w-xl flex-wrap items-end gap-x-3 gap-y-5"
    >
      {show === "all" ? null : <input type="hidden" name="show" value={show} />}
      <div className="min-w-0 flex-1 basis-full">
        <FormField
          id="q"
          type="search"
          label={t("label")}
          hint={t("hint")}
          defaultValue={q}
          maxLength={MINE_WORDS_MAX}
        />
      </div>
      <div className="min-w-0 flex-1 basis-40">
        <SelectField
          id="sort"
          label={t("sort")}
          defaultValue={sort}
          options={MINE_ORDERS.map((order) => ({ value: order, label: t(`orders.${order}`) }))}
        />
      </div>
      <Button type="submit" variant="secondary">
        {t("find")}
      </Button>
      {q ? (
        <Link href={mineAddress({ show, sort })} className={buttonVariants({ variant: "outline" })}>
          {t("showAll")}
        </Link>
      ) : null}
    </Form>
  );
}

async function Track({ track, canOpen }: { track: ShownTrack; canOpen: boolean }) {
  const [t, tFeed, format] = await Promise.all([
    getTranslations("pool.mine"),
    getTranslations("pool.feed"),
    getFormatter(),
  ]);
  const { entryId, title, artist, inPool, bpm, musicalKey, day, depth, links } = track;
  const opens = inPool && canOpen;
  const name = title ?? t("withheld");
  const facts = [bpm === null ? null : tFeed("bpm", { bpm }), musicalKey].filter(
    (fact) => fact !== null,
  );
  const pressed = [
    track.keptAt ? t("kept") : null,
    track.like ? t("like") : null,
    track.wouldPlay ? t("wouldPlay") : null,
  ].filter((word) => word !== null);
  return (
    <li className="relative flex min-w-0 gap-3 py-4">
      <SmallCover src={opens && track.hasArtwork ? `/pool/tracks/${entryId}/artwork` : null} />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
        <h3 className="font-medium wrap-anywhere">
          {opens ? (
            <Link
              href={`/pool?track=${entryId}`}
              // The cover beside it opens the track as well.
              className="underline underline-offset-4 after:absolute after:start-0 after:top-4 after:size-16 hover:text-primary-ink focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <bdi>{title}</bdi>
            </Link>
          ) : (
            <bdi>{name}</bdi>
          )}
        </h3>
        {artist ? (
          <p className="text-sm wrap-anywhere text-muted-foreground">
            <bdi>{artist}</bdi>
          </p>
        ) : null}
        {facts.length > 0 ? (
          <p className="flex flex-wrap gap-x-3 text-sm wrap-anywhere">
            {facts.map((fact) => (
              <bdi key={fact}>{fact}</bdi>
            ))}
          </p>
        ) : null}
        {inPool || title === null ? null : (
          <p className="text-sm text-muted-foreground">{t("over")}</p>
        )}
        {links.length > 0 ? (
          <div className="py-2">
            <OutNowLinks name={name} links={links} />
          </div>
        ) : null}
        {pressed.length > 0 ? <p className="text-sm text-success">{pressed.join(" · ")}</p> : null}
        {day === null ? null : (
          <p className="text-sm text-muted-foreground">
            {t(depth === 0 ? "heardStart" : depth === 100 ? "heardEnd" : "heard", {
              // A day of the pool is a day in UTC, wherever the listener is.
              day: format.dateTime(new Date(`${day}T00:00:00Z`), {
                dateStyle: "medium",
                timeZone: "UTC",
              }),
              percent: depth,
            })}
          </p>
        )}
        <div className="-ms-2.5 flex flex-wrap empty:hidden">
          {track.keptAt ? (
            <TakeBack
              variant="ghost"
              size="sm"
              action={stopKeepingAction.bind(null, entryId)}
              label={t("stopKeepingLabel", { track: name })}
              done={t("notKept", { track: name })}
              question={opens ? undefined : t("stopKeepingQuestion")}
            >
              {t("stopKeeping")}
            </TakeBack>
          ) : null}
          {track.like || track.wouldPlay ? (
            <TakeBack
              variant="ghost"
              size="sm"
              action={takeBackLikesAction.bind(null, entryId)}
              label={t("takeBackLabel", { track: name })}
              done={t("takenBack", { track: name })}
              question={opens ? undefined : t("takeBackQuestion")}
            >
              {t("takeBack")}
            </TakeBack>
          ) : null}
        </div>
      </div>
    </li>
  );
}
