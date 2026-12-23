"use client";

import { GripVertical, X } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useId, useRef, useState, type PointerEvent } from "react";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { ReleaseHeading } from "@/components/listen/listen-heading";
import { ListenSection, ListenShell } from "@/components/listen/listen-layout";
import { ListenVisit } from "@/components/listen/listen-visit";
import { LookPart } from "@/components/listen/look-part";
import { WillPlay } from "@/components/listen/will-play";
import { PersonalCopyNote } from "@/components/plans/personal-copy-note";
import { TrackArtwork } from "@/components/track-artwork";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { cn } from "@/lib/utils";
import {
  CATALOG_DOWNLOADS,
  CONTACT_TIERS,
  MAX_CATALOG_TRACKS,
  catalogWordLimits,
  type CatalogDownload,
  type CatalogSettingsInput,
  type CatalogWordKey,
  type CatalogWords,
} from "@/server/domain/catalog";
import type { SavedLook, ShownLogo } from "@/server/domain/listening-look";
import { moveItem } from "@/server/domain/release-order";
import type { CatalogCandidate, StoredCatalog } from "@/server/repositories/catalog";
import { trackLabel } from "../../campaigns/labels";
import { BUTTON_SIZE, MoveButton, type Direction } from "../releases/release-editor";
import type { CatalogSaveState } from "./actions";

type Row = CatalogCandidate & { download: CatalogDownload };

const idle: CatalogSaveState = { status: "idle" };
const keep = async () => ({ status: "idle" as const, answer: null });

/**
 * The catalog in one form: its tracks in order with a download setting each,
 * who gets it, and its words, with the page as people see it beside them.
 * Everyone can try it; saving needs the plan.
 */
export function CatalogEditor({
  action,
  initial,
  library,
  lists,
  audienceCount,
  included,
  planName,
  personalCopy,
  artistName,
  look,
  logo,
}: {
  action: (state: CatalogSaveState, formData: FormData) => Promise<CatalogSaveState>;
  initial: StoredCatalog;
  library: CatalogCandidate[];
  lists: string[];
  audienceCount: number;
  included: boolean;
  planName: string;
  /** No plans on this copy: the extras are on linktrack.app (ADR 0005). */
  personalCopy: boolean;
  artistName: string;
  look: SavedLook | null;
  logo: ShownLogo | null;
}) {
  const t = useTranslations("catalog.editor");
  const copyNote = useTranslations("personalCopy");
  const tCatalog = useTranslations("catalog");
  const [state, formAction, pending] = useActionState(action, idle);
  const [tracks, setTracks] = useState<Row[]>(initial.tracks);
  const [inEmails, setInEmails] = useState(initial.inEmails);
  const [audience, setAudience] = useState(initial.audience);
  const [chosenLists, setChosenLists] = useState(initial.lists);
  const [tiers, setTiers] = useState(initial.tiers);
  const [words, setWords] = useState<CatalogWords>(initial.words);
  const planNote = useRef<HTMLDivElement>(null);
  const planNeeded = state.status === "error" && state.error === "plan_needed";
  useEffect(() => {
    if (planNeeded) planNote.current?.focus();
  }, [planNeeded]);

  const settings: CatalogSettingsInput = {
    inEmails,
    audience,
    lists: audience === "chosen" ? [...chosenLists] : [],
    tiers: audience === "chosen" ? [...tiers] : [],
    words,
    tracks: tracks.map(({ trackId, download }) => ({ trackId, download })),
  };
  const toggle = <T,>(items: readonly T[], item: T) =>
    items.includes(item) ? items.filter((other) => other !== item) : [...items, item];

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <form action={formAction} className="flex min-w-0 flex-col gap-8">
        <input type="hidden" name="settings" value={JSON.stringify(settings)} />
        {included ? null : (
          <p className="text-sm text-muted-foreground">
            {personalCopy ? copyNote("catalogTryItOut") : t("tryItOut", { plan: planName })}
          </p>
        )}
        <TrackList tracks={tracks} setTracks={setTracks} library={library} />

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 font-pixel text-xl">{t("who.heading")}</legend>
          {(["everyone", "chosen"] as const).map((choice) => (
            <label key={choice} className="flex items-center gap-3">
              <input
                type="radio"
                name="catalog-audience"
                checked={audience === choice}
                onChange={() => setAudience(choice)}
                className="size-5 accent-primary"
              />
              {t(`who.${choice}`)}
            </label>
          ))}
          {audience === "chosen" ? (
            <div className="flex flex-col gap-3 ps-8">
              <fieldset className="flex flex-col gap-2">
                <legend className="text-sm font-medium">{t("who.lists")}</legend>
                {lists.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t("who.noLists")}</p>
                ) : (
                  <div className="flex flex-wrap gap-x-5 gap-y-2">
                    {lists.map((list) => (
                      <label key={list} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={chosenLists.includes(list)}
                          onChange={() => setChosenLists(toggle(chosenLists, list))}
                          className="size-5 accent-primary"
                        />
                        {list}
                      </label>
                    ))}
                  </div>
                )}
              </fieldset>
              <fieldset className="flex flex-col gap-2">
                <legend className="text-sm font-medium">{t("who.tiers")}</legend>
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  {CONTACT_TIERS.map((tier) => (
                    <label key={tier} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={tiers.includes(tier)}
                        onChange={() => setTiers(toggle(tiers, tier))}
                        className="size-5 accent-primary"
                      />
                      {t("who.tier", { tier })}
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
          ) : null}
          <p className="text-sm text-muted-foreground">
            {t("who.count", { count: audienceCount })}
          </p>
          <label className="flex items-start gap-3 pt-2">
            <input
              type="checkbox"
              checked={inEmails}
              onChange={(event) => setInEmails(event.target.checked)}
              className="mt-0.5 size-5 shrink-0 accent-primary"
            />
            <span className="flex flex-col gap-1">
              <span>{t("who.inEmails")}</span>
              <span className="text-sm text-muted-foreground">
                {t("who.inEmailsHint", { field: "{{catalog_link}}" })}
              </span>
            </span>
          </label>
          <p className="text-sm text-muted-foreground">{t("who.perPerson")}</p>
        </fieldset>

        <fieldset className="flex flex-col gap-4">
          <legend className="mb-2 font-pixel text-xl">{t("words.heading")}</legend>
          <p className="text-sm text-muted-foreground">{t("words.hint")}</p>
          <WordField
            name="heading"
            label={t("words.pageHeading")}
            placeholder={tCatalog("page.heading", { artist: artistName })}
            words={words}
            setWords={setWords}
          />
          <WordField
            name="section"
            label={t("words.section")}
            placeholder={tCatalog("page.section")}
            words={words}
            setWords={setWords}
          />
          <WordField
            name="emailLine"
            label={t("words.emailLine")}
            placeholder={tCatalog("emailLineDefault")}
            words={words}
            setWords={setWords}
          />
        </fieldset>

        <div className="flex flex-col gap-3">
          <FormError
            message={
              state.status === "error" && state.error !== "plan_needed"
                ? t(`errors.${state.error}`)
                : null
            }
          />
          {planNeeded ? (
            <div
              ref={planNote}
              tabIndex={-1}
              role="group"
              aria-labelledby="catalog-plan-title"
              className="flex flex-col gap-3 pixel-box border bg-card p-5 outline-none"
            >
              {personalCopy ? (
                <PersonalCopyNote
                  titleId="catalog-plan-title"
                  headingClassName="font-pixel text-xl"
                />
              ) : (
                <>
                  <h2 id="catalog-plan-title" className="font-pixel text-xl">
                    {t("plan.title", { plan: planName })}
                  </h2>
                  <p className="text-sm">{t("plan.body", { plan: planName })}</p>
                  <Link
                    href="/settings/plan"
                    className={buttonVariants({ variant: "outline", className: "self-start" })}
                  >
                    {t("plan.link")}
                  </Link>
                </>
              )}
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" pending={pending}>
              {pending ? t("saving") : t("save")}
            </Button>
            {state.status === "saved" && !pending ? (
              <span role="status" className="text-sm text-muted-foreground">
                {t("saved")}
              </span>
            ) : null}
            <Link
              href="/tracks/catalog/results"
              className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              {t("results")}
            </Link>
          </div>
        </div>
      </form>
      <CatalogPreview
        tracks={tracks}
        words={words}
        artistName={artistName}
        look={look}
        logo={logo}
      />
    </div>
  );
}

function WordField({
  name,
  label,
  placeholder,
  words,
  setWords,
}: {
  name: CatalogWordKey;
  label: string;
  placeholder: string;
  words: CatalogWords;
  setWords: (words: CatalogWords) => void;
}) {
  return (
    <FormField
      id={`catalog-word-${name}`}
      label={label}
      placeholder={placeholder}
      maxLength={catalogWordLimits[name]}
      value={words[name] ?? ""}
      onChange={(event) => setWords({ ...words, [name]: event.target.value })}
    />
  );
}

/** The catalog's tracks: order, download setting and removal, plus adding one. */
function TrackList({
  tracks,
  setTracks,
  library,
}: {
  tracks: Row[];
  setTracks: (tracks: Row[]) => void;
  library: CatalogCandidate[];
}) {
  const t = useTranslations("catalog.editor");
  const pickId = useId();
  const [picked, setPicked] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [dragging, setDragging] = useState<string | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const pickRef = useRef<HTMLSelectElement>(null);
  // A moved row leaves the page for a moment, and the focus with it.
  const refocus = useRef<{ trackId: string; direction: Direction } | null>(null);

  useEffect(() => {
    const target = refocus.current;
    if (!target) return;
    refocus.current = null;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-move="${target.direction}:${target.trackId}"]`)
      ?.focus();
  }, [tracks]);

  const available = library.filter(
    (choice) => !tracks.some((track) => track.trackId === choice.trackId),
  );
  const full = tracks.length >= MAX_CATALOG_TRACKS;
  const name = (track: CatalogCandidate) => trackLabel(track.title, track.version);

  function move(from: number, to: number) {
    const track = tracks[from];
    if (!track || to < 0 || to >= tracks.length || from === to) return;
    setTracks(moveItem(tracks, from, to));
    setAnnouncement(
      t("tracks.moved", { title: name(track), position: to + 1, count: tracks.length }),
    );
  }

  function moveByButton(index: number, direction: Direction) {
    const track = tracks[index];
    if (!track) return;
    refocus.current = { trackId: track.trackId, direction };
    move(index, direction === "up" ? index - 1 : index + 1);
  }

  function add() {
    const choice = available.find((track) => track.trackId === picked);
    if (!choice?.hasAudio || full) return;
    setTracks([...tracks, { ...choice, download: "off" }]);
    setPicked("");
    setAnnouncement(t("tracks.added", { title: name(choice), position: tracks.length + 1 }));
  }

  function remove(track: Row) {
    setTracks(tracks.filter((item) => item !== track));
    setAnnouncement(t("tracks.removed", { title: name(track) }));
    pickRef.current?.focus();
  }

  function setDownload(trackId: string, download: CatalogDownload) {
    setTracks(tracks.map((track) => (track.trackId === trackId ? { ...track, download } : track)));
  }

  /** The dragged row takes the place of the row under the pointer. */
  function dragOver(event: PointerEvent<HTMLElement>, trackId: string) {
    if (dragging !== trackId) return;
    const rows = [...(listRef.current?.children ?? [])];
    const to = rows.findIndex((row) => {
      const box = row.getBoundingClientRect();
      return event.clientY >= box.top && event.clientY < box.bottom;
    });
    const from = tracks.findIndex((track) => track.trackId === trackId);
    if (to !== -1 && from !== -1) move(from, to);
  }

  return (
    <fieldset className="flex min-w-0 flex-col gap-3">
      <legend className="mb-2 font-pixel text-xl">
        {t("tracks.heading", { count: tracks.length, max: MAX_CATALOG_TRACKS })}
      </legend>
      {tracks.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("tracks.none")}</p>
      ) : (
        <ol ref={listRef} className="flex flex-col gap-2">
          {tracks.map((track, index) => (
            <li
              key={track.trackId}
              className={cn(
                "flex flex-wrap items-center gap-2 pixel-box border bg-card p-2 sm:gap-3",
                dragging === track.trackId && "border-signal",
              )}
            >
              <span
                aria-hidden
                title={t("tracks.drag")}
                className="grid h-10 w-6 shrink-0 cursor-grab touch-none place-items-center text-muted-foreground select-none active:cursor-grabbing"
                onPointerDown={(event) => {
                  event.preventDefault();
                  event.currentTarget.setPointerCapture(event.pointerId);
                  setDragging(track.trackId);
                }}
                onPointerMove={(event) => dragOver(event, track.trackId)}
                onPointerUp={() => setDragging(null)}
                onPointerCancel={() => setDragging(null)}
              >
                <GripVertical className="size-5" />
              </span>
              <span className="w-5 shrink-0 text-end font-pixel text-sm text-muted-foreground">
                {index + 1}
              </span>
              <TrackArtwork url={track.artworkUrl} className="max-sm:hidden sm:size-12" />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="line-clamp-2 font-medium break-words">{name(track)}</span>
                <span className="text-xs text-muted-foreground">{t(`status.${track.status}`)}</span>
                {track.isArchived ? (
                  <Badge variant="outline" className="self-start">
                    {t("tracks.archived")}
                  </Badge>
                ) : null}
              </div>
              <div className="flex shrink-0 gap-0.5 sm:gap-1">
                <MoveButton
                  direction="up"
                  trackId={track.trackId}
                  label={t("tracks.moveUp", { title: name(track) })}
                  atEnd={index === 0}
                  onMove={() => moveByButton(index, "up")}
                />
                <MoveButton
                  direction="down"
                  trackId={track.trackId}
                  label={t("tracks.moveDown", { title: name(track) })}
                  atEnd={index === tracks.length - 1}
                  onMove={() => moveByButton(index, "down")}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className={BUTTON_SIZE}
                  aria-label={t("tracks.remove", { title: name(track) })}
                  onClick={() => remove(track)}
                >
                  <X aria-hidden />
                </Button>
              </div>
              <NativeSelect
                aria-label={t("tracks.download", { title: name(track) })}
                className="w-full sm:ms-14"
                value={track.download}
                onChange={(event) =>
                  setDownload(track.trackId, event.target.value as CatalogDownload)
                }
              >
                {CATALOG_DOWNLOADS.map((download) => (
                  <NativeSelectOption key={download} value={download}>
                    {t(`tracks.downloads.${download}`)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </li>
          ))}
        </ol>
      )}
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {full ? (
        <p className="text-sm text-muted-foreground">{t("tracks.full")}</p>
      ) : available.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("tracks.noneLeft")}</p>
      ) : (
        <div className="flex flex-col gap-2 pt-2">
          <Label htmlFor={pickId}>{t("tracks.pick")}</Label>
          <div className="flex flex-wrap gap-2">
            <NativeSelect
              ref={pickRef}
              id={pickId}
              className="min-w-48 flex-1"
              value={picked}
              onChange={(event) => setPicked(event.target.value)}
              aria-describedby={`${pickId}-hint`}
            >
              <NativeSelectOption value="">{t("tracks.choose")}</NativeSelectOption>
              {available.map((track) => (
                <NativeSelectOption
                  key={track.trackId}
                  value={track.trackId}
                  disabled={!track.hasAudio}
                >
                  {track.hasAudio ? name(track) : t("tracks.noAudio", { title: name(track) })}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <Button type="button" variant="secondary" disabled={picked === ""} onClick={add}>
              {t("tracks.add")}
            </Button>
          </div>
          <p id={`${pickId}-hint`} className="text-xs text-muted-foreground">
            {t("tracks.noAudioHint")}
          </p>
        </div>
      )}
    </fieldset>
  );
}

/**
 * The page at phone size, in the look recipients get now. Made of the page's
 * own parts with nothing to press; it follows every change before saving.
 */
function CatalogPreview({
  tracks,
  words,
  artistName,
  look,
  logo,
}: {
  tracks: Row[];
  words: CatalogWords;
  artistName: string;
  look: SavedLook | null;
  logo: ShownLogo | null;
}) {
  const t = useTranslations("catalog.editor");
  const tPage = useTranslations("catalog.page");
  return (
    <div
      role="group"
      aria-label={t("preview.label")}
      tabIndex={0}
      className="h-[min(34rem,70svh)] w-full overflow-y-auto overscroll-contain pixel-box border outline-none focus-visible:ring-3 focus-visible:ring-ring/50 lg:sticky lg:top-6 lg:h-160"
    >
      <LookPart look={look} className="flex min-h-full flex-col">
        <div inert className="flex flex-1 flex-col">
          <ListenShell as="div">
            <ListenVisit sessionId="preview">
              <ReleaseHeading
                artist={{ name: artistName, profileName: artistName, pictureId: null, logo }}
                title={words.heading || tPage("heading", { artist: artistName })}
                trackCount={tracks.length}
              />
              <p>{tPage("greeting", { name: t("preview.recipient") })}</p>
              <ListenSection id="catalog-preview-tracks" title={words.section || tPage("section")}>
                <ol className="flex flex-col divide-y divide-border">
                  {tracks.map((track, index) => (
                    <li key={track.trackId} className="flex flex-col gap-2 py-3">
                      <p className="font-medium break-words">
                        <span className="text-muted-foreground">{index + 1}. </span>
                        {trackLabel(track.title, track.version)}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {tPage(`status.${track.status}`)}
                      </p>
                      <WillPlay action={keep} initial={null} disabled={false} />
                      {track.download === "after_answer" ? (
                        <p className="text-sm text-muted-foreground">{tPage("answerFirst")}</p>
                      ) : null}
                    </li>
                  ))}
                </ol>
              </ListenSection>
            </ListenVisit>
          </ListenShell>
        </div>
      </LookPart>
    </div>
  );
}
