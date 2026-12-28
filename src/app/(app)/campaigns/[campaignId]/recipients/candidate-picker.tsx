"use client";

import { useTranslations } from "next-intl";
import { startTransition, useActionState, useId, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { ListPager } from "@/components/list-pager";
import { PixelIcon } from "@/components/pixel/icons";
import { Button } from "@/components/ui/button";
import { pageWindow } from "@/lib/pages";
import {
  canBePickedWithOthers,
  dropList,
  dropPeople,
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
  const [, formAction, pending] = useActionState(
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
  /** The person whose other channels are open. */
  const [changing, setChanging] = useState<string | null>(null);
  const [showPicked, setShowPicked] = useState(false);
  const [loadingList, setLoadingList] = useState<string | null>(null);
  /** What pressing a list did. */
  const [listSaid, setListSaid] = useState("");
  /** Which of the two buttons was pressed, so only that one looks busy. */
  const [pressed, setPressed] = useState<"next" | "stay">("next");
  const pickedToggle = useRef<HTMLButtonElement>(null);
  const pickedPanel = useRef<HTMLElement>(null);
  const top = useRef<HTMLDivElement>(null);

  // The page came again from the server: what was added is no longer a pick,
  // and neither is somebody who opted out in the meantime.
  const [seen, setSeen] = useState({ all, resetKey });
  if (seen.all !== all || seen.resetKey !== resetKey) {
    setSeen({ all, resetKey });
    if (resetKey !== null && resetKey !== seen.resetKey) {
      setPicks(NOBODY);
      setListSaid("");
      setShowPicked(false);
      setChanging(null);
    } else {
      setPicks(stillPicked(picks, all.people, addedKeys));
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
    setChanging(null);
  };

  const pressList = async (list: PeopleList) => {
    if (loadingList !== null) return;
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
      setLoadingList(list.name);
      loaded = await loadPeople(campaignId, { ...NO_FILTERS, tag: list.name });
      setLoadingList(null);
      if (loaded === null) {
        setListSaid(t("lists.failed", { list: list.name }));
        return;
      }
      remember(loaded.people);
    }
    const members = loaded.people;
    // Picks may have changed while the list was loading.
    setPicks((now) => pickPeople(now, members, list.name));
    setListSaid(
      t("lists.picked", {
        list: list.name,
        ...listResult(members, loaded.complete ? members.length : list.people),
      }),
    );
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
    setPicks(NOBODY);
    setShowPicked(false);
    setListSaid("");
    // The bar's button is gone with the last pick.
    top.current?.focus({ preventScroll: true });
  };

  // Another step in the step bar adds what is picked first, like the button.
  const guard = (to: OpenStep): LeaveAnswer => {
    if (picks.size === 0) return "go";
    // More than can be added at once: the artist decides.
    if (tooMany) return "ask";
    const data = new FormData();
    for (const key of keys) data.append("recipient", key);
    data.set("then", to);
    startTransition(() => formAction(data));
    return "saving";
  };
  useStepGuard({
    guard,
    unsaved: picks.size > 0 && !pending,
    discard: () => setPicks(NOBODY),
  });

  const note = () => {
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
              <span className="ms-auto text-muted-foreground">
                {searching
                  ? t("searching")
                  : t(complete ? "found" : "foundFirst", { count: people.length })}
              </span>
            </div>
            {failed ? (
              <p role="alert" className="flex flex-wrap items-center gap-x-3 text-sm">
                {t("searchFailed")}
                <Button type="button" variant="link" size="sm" className="px-0" onClick={retry}>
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
                    onClick={() => changeFilters(NO_FILTERS)}
                  >
                    {t("clear")}
                  </Button>
                </p>
              )
            ) : (
              <ul className="divide-y divide-border pixel-box border">
                {onPage.map((person) => (
                  <PersonRow
                    key={person.contactId}
                    person={person}
                    pick={picks.get(person.contactId)}
                    warm={warmIds.includes(person.contactId)}
                    showAddress={sameName.has(person.contactId)}
                    open={changing === person.contactId}
                    onPick={(on) => setPicks(pickPerson(picks, person, on))}
                    onChannel={(channel, on) => setPicks(pickChannel(picks, person, channel, on))}
                    onOpen={(open) => setChanging(open ? person.contactId : null)}
                  />
                ))}
              </ul>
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
          showPicked && picks.size > 0 ? (
            <PickedPeople
              id={pickedId}
              ref={pickedPanel}
              picks={picks}
              known={known}
              onRemove={(person) => setPicks(pickPerson(picks, person, false))}
              onClear={clearPicks}
              onClose={closePicked}
            />
          ) : null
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
          pending={pending && pressed === "next"}
          disabled={pending || tooMany || (picks.size === 0 && inCampaign === 0)}
          onClick={() => setPressed("next")}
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
            pending={pending && pressed === "stay"}
            disabled={pending || tooMany}
            onClick={() => setPressed("stay")}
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
