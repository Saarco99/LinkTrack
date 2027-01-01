"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { startTransition, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { BellNeedsDevice } from "@/components/contact-bell";
import { ListPager } from "@/components/list-pager";
import { PixelIcon } from "@/components/pixel/icons";
import { Button } from "@/components/ui/button";
import { useHydrated } from "@/components/use-hydrated";
import { pageWindow } from "@/lib/pages";
import {
  canBePickedWithOthers,
  dropList,
  dropPeople,
  hasSeveralWays,
  isFiltered,
  listIsPicked,
  listResult,
  MAX_PICKS,
  NO_FILTERS,
  pickChannel,
  pickKeys,
  pickPeople,
  pickPerson,
  sameNameIds,
  stillPicked,
  type PeopleFilters,
  type Picks,
} from "@/server/domain/campaign-recipients";
import type { OpenStep } from "@/server/domain/campaign-steps";
import { StepBar, stepButtonClass } from "../../step-bar";
import { useStepGuard, type LeaveAnswer } from "../../step-guard";
import { ListButtons, type PeopleList } from "./list-buttons";
import { PeopleSearch, QuietStatus } from "./people-search";
import { PersonRow } from "./person-row";
import { PickedPeople } from "./picked-people";
import { loadPeople, usePeople, type LoadedPeople } from "./use-people";

const PAGE_SIZE = 20;
const NOBODY: Picks = new Map();
/** Where a press goes on to: a step, or this one again to pick more. */
type Target = OpenStep | "stay";

/**
 * The people step: pick, then go on or stay to pick more. Picks outlive a
 * search, a filter and a change of page, so people can be gathered from
 * several places; the bar at the bottom always says how many there are.
 */
export function CandidatePicker({
  campaignId,
  action,
  people: all,
  opened,
  lists,
  genres,
  warmIds,
  addedKeys,
  resetKey,
  hasDevice,
  inCampaign,
  messageWritten,
  noContacts,
  children,
}: {
  campaignId: string;
  action: (formData: FormData) => Promise<void>;
  /** The artist's contacts, without a filter. */
  people: LoadedPeople;
  /** The filters in the address, such as the list the campaign was started from. */
  opened: { filters: PeopleFilters; loaded: LoadedPeople | null };
  lists: readonly PeopleList[];
  genres: readonly string[];
  /** Contacts who usually listen all the way through, to pick first. */
  warmIds: readonly string[];
  /** "contact:channel" for everything already in the campaign. */
  addedKeys: readonly string[];
  /** Changes when picks were just added, which clears them here. */
  resetKey: string | null;
  /** The artist has notifications on somewhere, so a bell can ring. */
  hasDevice: boolean;
  inCampaign: number;
  messageWritten: boolean;
  /** Shown when there is nobody to pick from at all. */
  noContacts: ReactNode;
  /** The people already in the campaign, between the list and the bar. */
  children: ReactNode;
}) {
  const t = useTranslations("campaigns.recipients");
  const formId = useId();
  const pickedId = useId();
  const [, formAction, pending] = useServerAction(
    (_previous: void, formData: FormData) => action(formData),
    undefined,
  );
  const [filters, setFilters] = useState(opened.filters);
  const { known, remember, people, complete, searching, failed, retry } = usePeople({
    campaignId,
    all,
    opened: opened.loaded && { filters: opened.filters, loaded: opened.loaded },
    filters,
  });
  const [picks, setPicks] = useState<Picks>(NOBODY);
  const [page, setPage] = useState(1);
  const [hasRung, setHasRung] = useState(false);
  const [showPicked, setShowPicked] = useState(false);
  const [loadingList, setLoadingList] = useState<string | null>(null);
  /** Pressed while a list was loading: it goes on by itself once the list is picked. */
  const [waiting, setWaiting] = useState<Target | null>(null);
  /** Why a press did not go on, said where the artist pressed. */
  const [barSaid, setBarSaid] = useState("");
  /** What pressing a list did. */
  const [listSaid, setListSaid] = useState("");
  /** Which of the two buttons was pressed, so only that one looks busy. */
  const [pressed, setPressed] = useState<"next" | "stay">("next");
  const pickedToggle = useRef<HTMLButtonElement>(null);
  const pickedPanel = useRef<HTMLElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const results = useRef<HTMLSpanElement>(null);
  const ready = useHydrated();
  const listRequest = useRef<AbortController>(null);
  // The page as it is when a list arrives, not as it was when it was asked for.
  const latest = useRef({ picks, filters, waiting });
  useEffect(() => {
    latest.current = { picks, filters, waiting };
  }, [picks, filters, waiting]);
  // Gone or hidden, for example with Back: nothing may go on from here by itself.
  useEffect(() => () => listRequest.current?.abort(), []);

  const startOver = () => {
    setPicks(NOBODY);
    setListSaid("");
    setBarSaid("");
    setShowPicked(false);
  };

  // The page came again from the server: what was added is no longer a pick,
  // and neither is somebody who opted out in the meantime.
  const [seen, setSeen] = useState({ all, resetKey });
  if (seen.all !== all || seen.resetKey !== resetKey) {
    setSeen({ all, resetKey });
    if (resetKey !== null && resetKey !== seen.resetKey) {
      startOver();
    } else {
      setPicks(stillPicked(picks, all, addedKeys));
    }
  }

  const keys = pickKeys(picks);
  const tooMany = keys.length > MAX_PICKS;
  const filtered = isFiltered(filters);
  const pages = pageWindow(people.length, page, PAGE_SIZE);
  const onPage = people.slice(pages.offset, pages.offset + PAGE_SIZE);
  const sameName = sameNameIds(people);
  const pickable = people.filter(canBePickedWithOthers);
  const allPicked = pickable.length > 0 && pickable.every((person) => picks.has(person.contactId));

  const changeFilters = (next: PeopleFilters) => {
    setFilters(next);
    setPage(1);
  };

  const send = (chosen: Picks, kept: PeopleFilters, to: Target) => {
    const data = new FormData();
    for (const [name, value] of Object.entries(kept)) data.set(name, value);
    for (const key of pickKeys(chosen)) data.append("recipient", key);
    data.set("then", to);
    startTransition(() => formAction(data));
  };

  const pressList = async (list: PeopleList) => {
    if (loadingList !== null || pending) return;
    setBarSaid("");
    if (listIsPicked(picks, list.name)) {
      setPicks(dropList(picks, list.name));
      setListSaid(t("lists.off", { list: list.name }));
      return;
    }
    let loaded: LoadedPeople | null = {
      people: all.people.filter((person) => person.tags.includes(list.name)),
      complete: all.complete,
    };
    if (!all.complete) {
      const request = new AbortController();
      listRequest.current = request;
      setLoadingList(list.name);
      loaded = await loadPeople(
        campaignId,
        { ...NO_FILTERS, tag: list.name },
        { signal: request.signal, whole: true },
      );
      setLoadingList(null);
      setWaiting(null);
      if (request.signal.aborted) return;
      if (loaded === null) {
        setBarSaid(t("lists.failed", { list: list.name }));
        return;
      }
      remember(loaded.people);
    }
    const members = loaded.people;
    const result = listResult(members, loaded.complete ? members.length : list.people);
    const said = t("lists.picked", { list: list.name, max: MAX_PICKS, ...result });
    const now = latest.current;
    const next = pickPeople(now.picks, members, list.name);
    setPicks(next);
    setListSaid(said);
    if (now.waiting === null) return;
    // Going on without anybody from the list would hide that nobody was picked.
    if (result.picked === 0) setBarSaid(said);
    else if (pickKeys(next).length <= MAX_PICKS) send(next, now.filters, now.waiting);
  };

  const openPicked = () => {
    flushSync(() => setShowPicked(true));
    pickedPanel.current?.focus();
  };
  const closePicked = () => {
    setShowPicked(false);
    pickedToggle.current?.focus();
  };
  const clearPicks = () => {
    startOver();
    // The bar's button is gone with the last pick.
    top.current?.focus({ preventScroll: true });
  };

  // Another step in the step bar adds what is picked first, like the button.
  const guard = (to: OpenStep): LeaveAnswer => {
    if (loadingList !== null) {
      setWaiting(to);
      return "saving";
    }
    if (picks.size === 0) return "go";
    // More than can be added at once: the artist decides.
    if (tooMany) return "ask";
    send(picks, filters, to);
    return "saving";
  };
  useStepGuard({
    guard,
    unsaved: (picks.size > 0 || loadingList !== null) && !pending,
    // Asked about leaving, the artist answers: no step opens by itself behind the question.
    onAsk: () => setWaiting(null),
    discard: () => {
      listRequest.current?.abort();
      startOver();
    },
  });

  /** Goes on by itself, or keeps the press until the list that is loading is picked. */
  const pressSubmit = (event: { preventDefault: () => void }, to: Target) => {
    setPressed(to === "stay" ? "stay" : "next");
    setBarSaid("");
    if (loadingList === null) return;
    event.preventDefault();
    setWaiting(to);
  };

  const note = () => {
    if (loadingList !== null) return t("bar.loadingList", { list: loadingList });
    if (tooMany) return t("bar.tooMany", { max: MAX_PICKS });
    if (picks.size > 0) return t("bar.pickedHint");
    return inCampaign > 0 ? t("bar.inCampaign", { count: inCampaign }) : t("bar.pickFirst");
  };

  return (
    <div className="flex flex-col gap-8">
      {/* Only what is sent: Enter in the search must not go on to the next step. */}
      <form id={formId} action={formAction} className="hidden">
        {Object.entries(filters).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        {keys.map((key) => (
          <input key={key} type="hidden" name="recipient" value={key} />
        ))}
      </form>
      {all.people.length === 0 ? (
        noContacts
      ) : (
        <div
          ref={top}
          tabIndex={-1}
          role="group"
          aria-labelledby="add-heading"
          className="flex flex-col gap-4 outline-none"
        >
          <ListButtons
            // The list the campaign was started from comes first.
            lists={[
              ...lists.filter((list) => list.name === opened.filters.tag),
              ...lists.filter((list) => list.name !== opened.filters.tag),
            ]}
            isPicked={(list) => listIsPicked(picks, list)}
            loading={loadingList}
            onPress={pressList}
          />
          <p
            role="status"
            className="border-s-2 border-signal ps-3 text-sm break-words empty:hidden"
          >
            {listSaid}
          </p>
          <PeopleSearch
            filters={filters}
            lists={lists.map((list) => list.name)}
            genres={genres}
            onChange={changeFilters}
            onClear={() => changeFilters(NO_FILTERS)}
          />
          <QuietStatus
            text={
              filtered && !searching && !failed
                ? t(complete ? "foundStatus" : "foundFirst", { count: people.length })
                : ""
            }
          />
          <div className="flex flex-col gap-2">
            <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 text-sm">
              {pickable.length > 1 && !searching ? (
                <label className="flex min-h-11 cursor-pointer items-center gap-3 ps-3.5 pe-3">
                  <input
                    type="checkbox"
                    className="size-5 accent-primary"
                    disabled={!ready}
                    checked={allPicked}
                    onChange={(event) =>
                      setPicks(
                        event.target.checked
                          ? pickPeople(picks, pickable)
                          : dropPeople(picks, pickable),
                      )
                    }
                  />
                  {t("pickAll", { count: pickable.length })}
                </label>
              ) : null}
              <span
                ref={results}
                tabIndex={-1}
                className="ms-auto text-muted-foreground outline-none"
              >
                {searching
                  ? t("searching")
                  : t(complete ? "found" : "foundFirst", { count: people.length })}
              </span>
            </div>
            {failed ? (
              <p role="alert" className="flex flex-wrap items-center gap-x-3 text-sm">
                {t("searchFailed")}
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="px-0"
                  onClick={() => {
                    retry();
                    // The button goes; the line with how many were found stays.
                    results.current?.focus();
                  }}
                >
                  {t("tryAgain")}
                </Button>
              </p>
            ) : null}
            {people.length === 0 ? (
              searching || failed ? null : (
                <p className="flex flex-wrap items-center gap-x-3 text-muted-foreground">
                  {t("noMatches")}
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="px-0"
                    onClick={() => {
                      changeFilters(NO_FILTERS);
                      results.current?.focus();
                    }}
                  >
                    {t("clear")}
                  </Button>
                </p>
              )
            ) : (
              <>
                {onPage.some(hasSeveralWays) ? (
                  <p className="text-sm text-muted-foreground">{t("ways.hint")}</p>
                ) : null}
                <p role="status" className="text-sm text-muted-foreground empty:hidden">
                  {hasRung && !hasDevice ? <BellNeedsDevice /> : null}
                </p>
                <ul className="divide-y divide-border pixel-box border">
                  {onPage.map((person) => (
                    <PersonRow
                      key={person.contactId}
                      person={person}
                      pick={picks.get(person.contactId)}
                      warm={warmIds.includes(person.contactId)}
                      showAddress={sameName.has(person.contactId)}
                      onBell={() => setHasRung(true)}
                      onPick={(on) => setPicks(pickPerson(picks, person, on))}
                      onChannel={(channel, on) => setPicks(pickChannel(picks, person, channel, on))}
                    />
                  ))}
                </ul>
              </>
            )}
            {/* Keyed, so a new search is not read out as a new page as well. */}
            <ListPager key={JSON.stringify(filters)} window={pages} onPage={setPage} />
            {complete ? null : (
              <p className="text-sm text-muted-foreground">
                {t("firstOnly", { count: people.length })}
              </p>
            )}
          </div>
        </div>
      )}
      {children}
      <StepBar
        message={
          <>
            {barSaid ? (
              <p role="alert" className="text-sm break-words">
                {barSaid}
              </p>
            ) : null}
            {showPicked && picks.size > 0 ? (
              <PickedPeople
                id={pickedId}
                ref={pickedPanel}
                picks={picks}
                known={known}
                onRemove={(person) => setPicks(pickPerson(picks, person, false))}
                onClear={clearPicks}
                onClose={closePicked}
              />
            ) : null}
          </>
        }
        note={
          picks.size > 0 ? (
            <span className="flex flex-wrap items-center gap-x-3">
              <Button
                ref={pickedToggle}
                type="button"
                variant="outline"
                size="sm"
                aria-expanded={showPicked}
                aria-controls={pickedId}
                className="text-foreground"
                onClick={showPicked ? closePicked : openPicked}
              >
                {t("bar.picked", { count: picks.size })}
                <PixelIcon name="down" className={showPicked ? "size-3" : "size-3 rotate-180"} />
              </Button>
              {note()}
            </span>
          ) : (
            note()
          )
        }
      >
        <Button
          type="submit"
          form={formId}
          name="then"
          value="message"
          size="lg"
          pending={(pending || waiting !== null) && pressed === "next"}
          disabled={
            pending ||
            waiting !== null ||
            tooMany ||
            (picks.size === 0 && inCampaign === 0 && loadingList === null)
          }
          onClick={(event) => pressSubmit(event, "message")}
          className={stepButtonClass}
        >
          {t(messageWritten ? "bar.nextCheck" : "bar.nextWrite")}
        </Button>
        {picks.size > 0 ? (
          <Button
            type="submit"
            form={formId}
            name="then"
            value="stay"
            size="lg"
            variant="outline"
            pending={(pending || waiting !== null) && pressed === "stay"}
            disabled={pending || waiting !== null || tooMany}
            onClick={(event) => pressSubmit(event, "stay")}
            className="max-sm:px-3"
          >
            {t.rich("bar.addAndStay", {
              count: picks.size,
              // Both buttons fit one line on a phone, so the main one stays where it is.
              stay: (words) => <span className="max-sm:sr-only">{words}</span>,
            })}
          </Button>
        ) : null}
      </StepBar>
    </div>
  );
}
