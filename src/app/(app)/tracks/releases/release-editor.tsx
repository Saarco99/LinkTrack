"use client";

import { useServerAction } from "@/components/use-server-action";
import { ArrowDown, ArrowUp, GripVertical, X } from "lucide-react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type PointerEvent } from "react";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { TrackArtwork } from "@/components/track-artwork";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useErrorText } from "@/components/use-error-text";
import { useFirstError } from "@/components/use-first-error";
import { idleFormState, type FormAction } from "@/lib/form";
import { cn } from "@/lib/utils";
import { moveItem, releaseTrackBounds } from "@/server/domain/release-order";
import { trackLabel } from "../../campaigns/labels";
import { EmptyPageQuestion, useFocusBack } from "../empty-page-question";
import type { ReleaseFormState } from "./actions";

export interface EditorTrack {
  trackId: string;
  title: string;
  version: string | null;
  artworkUrl: string | null;
  isArchived: boolean;
  hasAudio: boolean;
}

/** Bigger on a phone, for a thumb. */
export const BUTTON_SIZE = "size-10 sm:size-8";

export type Direction = "up" | "down";

/**
 * The release's title and its tracks in playing order. Every track has up and
 * down buttons, which work with a keyboard, a screen reader and a thumb; the
 * handle is a shortcut for dragging with a mouse or a finger.
 */
export function ReleaseEditor({
  action,
  initial,
  library,
  mode,
}: {
  action: FormAction<ReleaseFormState>;
  initial: { title: string; tracks: EditorTrack[] };
  /** The artist's tracks that can be added. */
  library: EditorTrack[];
  mode: "create" | "edit";
}) {
  const t = useTranslations("releases.form");
  const errorText = useErrorText();
  const pickId = useId();
  const format = useFormatter();
  const [state, formAction, pending, notReached] = useServerAction<ReleaseFormState>(
    action,
    idleFormState,
  );
  const form = useFirstError(state);
  // Controlled, so React's reset after the action keeps the title.
  const [title, setTitle] = useState(initial.title);
  const [tracks, setTracks] = useState(initial.tracks);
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

  const failed = state.status === "error" ? state : null;
  const [declined, setDeclined] = useState<ReleaseFormState | null>(null);
  // Another list of tracks, or "Not yet", takes the question away.
  const asked =
    state.status === "confirm" &&
    state !== declined &&
    state.trackIds.join() === tracks.map((track) => track.trackId).join()
      ? state
      : null;
  const saveButton = useRef<HTMLButtonElement>(null);
  const giveFocusBack = useFocusBack(saveButton);
  const available = library.filter(
    (choice) => !tracks.some((track) => track.trackId === choice.trackId),
  );
  const full = tracks.length >= releaseTrackBounds.max;
  const name = (track: EditorTrack) => trackLabel(track.title, track.version);

  function move(from: number, to: number) {
    const track = tracks[from];
    if (!track || to < 0 || to >= tracks.length || from === to) return;
    setTracks(moveItem(tracks, from, to));
    setAnnouncement(t("moved", { title: name(track), position: to + 1, count: tracks.length }));
  }

  function moveByButton(index: number, direction: Direction) {
    const track = tracks[index];
    if (!track) return;
    refocus.current = { trackId: track.trackId, direction };
    move(index, direction === "up" ? index - 1 : index + 1);
  }

  function add() {
    const choice = available.find((track) => track.trackId === picked);
    if (!choice || full) return;
    setTracks([...tracks, choice]);
    setPicked("");
    setAnnouncement(t("added", { title: name(choice), position: tracks.length + 1 }));
  }

  function remove(track: EditorTrack) {
    setTracks(tracks.filter((item) => item !== track));
    setAnnouncement(t("removed", { title: name(track) }));
    pickRef.current?.focus();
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
    <form ref={form} action={formAction} className="flex max-w-3xl flex-col gap-6" noValidate>
      <FormError
        message={
          failed?.formError === "trackUnavailable"
            ? t("trackUnavailable")
            : (errorText(failed?.formError) ?? null)
        }
      />
      <FormField
        id="title"
        label={t("title")}
        hint={t("titleHint")}
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        error={errorText(failed?.fieldErrors.title)}
        required
      />

      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend className="mb-2 font-pixel text-sm">
          {t("tracks", { count: tracks.length, max: releaseTrackBounds.max })}
        </legend>
        {tracks.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("noTracks")}</p>
        ) : (
          <ol ref={listRef} className="flex flex-col gap-2">
            {tracks.map((track, index) => (
              <li
                key={track.trackId}
                className={cn(
                  "flex items-center gap-2 pixel-box border bg-card p-2 sm:gap-3",
                  dragging === track.trackId && "border-signal",
                )}
              >
                <input type="hidden" name="trackId" value={track.trackId} />
                <span
                  aria-hidden
                  title={t("drag")}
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
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="line-clamp-2 font-medium break-words">{name(track)}</span>
                  {track.isArchived ? (
                    <Badge variant="outline" className="self-start">
                      {t("archived")}
                    </Badge>
                  ) : null}
                  {track.hasAudio ? null : (
                    <Link
                      href={`/tracks/${track.trackId}`}
                      className="tap-room text-xs text-signal underline underline-offset-4"
                    >
                      {t("noAudio")}
                    </Link>
                  )}
                </div>
                <div className="flex shrink-0 gap-0.5 sm:gap-1">
                  <MoveButton
                    direction="up"
                    trackId={track.trackId}
                    label={t("moveUp", { title: name(track) })}
                    atEnd={index === 0}
                    onMove={() => moveByButton(index, "up")}
                  />
                  <MoveButton
                    direction="down"
                    trackId={track.trackId}
                    label={t("moveDown", { title: name(track) })}
                    atEnd={index === tracks.length - 1}
                    onMove={() => moveByButton(index, "down")}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className={BUTTON_SIZE}
                    aria-label={t("remove", { title: name(track) })}
                    onClick={() => remove(track)}
                  >
                    <X aria-hidden />
                  </Button>
                </div>
              </li>
            ))}
          </ol>
        )}
        <p role="status" className="sr-only">
          {announcement}
        </p>
        {failed?.fieldErrors.trackIds ? (
          <p className="text-sm text-destructive" role="alert">
            {errorText(failed.fieldErrors.trackIds)}
          </p>
        ) : null}

        {full ? (
          <p className="text-sm text-muted-foreground">{t("full")}</p>
        ) : available.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("noneLeft")}</p>
        ) : (
          <div className="flex flex-col gap-2 pt-2">
            <Label htmlFor={pickId}>{t("pick")}</Label>
            <div className="flex flex-wrap gap-2">
              <NativeSelect
                ref={pickRef}
                id={pickId}
                className="min-w-48 flex-1"
                value={picked}
                onChange={(event) => setPicked(event.target.value)}
                aria-describedby={`${pickId}-hint`}
              >
                <NativeSelectOption value="">{t("choose")}</NativeSelectOption>
                {available.map((track) => (
                  <NativeSelectOption key={track.trackId} value={track.trackId}>
                    {name(track)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <Button type="button" variant="secondary" disabled={picked === ""} onClick={add}>
                {t("add")}
              </Button>
            </div>
            <p id={`${pickId}-hint`} className="text-xs text-muted-foreground">
              {t("pickHint")}
            </p>
          </div>
        )}
      </fieldset>

      <div className="flex flex-wrap items-center gap-3">
        {/* Off while the question is open, so Enter in a field never answers it. */}
        <Button
          ref={saveButton}
          type="submit"
          pending={pending && !asked}
          disabled={pending || asked !== null}
        >
          {pending ? t("saving") : t(mode === "create" ? "create" : "save")}
        </Button>
        {state.status === "saved" && !pending && !notReached ? (
          <span role="status" className="text-sm text-muted-foreground">
            {t("saved")}
          </span>
        ) : null}
      </div>
      {asked ? (
        <EmptyPageQuestion
          key={asked.people}
          question={t("ask.question", { tracks: format.list(asked.silent) })}
          buttons={
            <>
              <Button type="submit" name="agreedPeople" value={asked.people} pending={pending}>
                {t("ask.yes")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => {
                  setDeclined(asked);
                  giveFocusBack();
                }}
              >
                {t("ask.no")}
              </Button>
            </>
          }
        >
          <p className="text-signal">{t("ask.people", { people: asked.people })}</p>
          <p>{t("ask.then", { count: asked.silent.length })}</p>
          <p>{t("ask.addFirst")}</p>
        </EmptyPageQuestion>
      ) : null}
    </form>
  );
}

/**
 * Stays focusable at the end of the list (aria-disabled), so a keyboard user
 * who moved a track all the way up does not lose their place.
 */
export function MoveButton({
  direction,
  trackId,
  label,
  atEnd,
  onMove,
}: {
  direction: Direction;
  trackId: string;
  label: string;
  atEnd: boolean;
  onMove: () => void;
}) {
  const Icon = direction === "up" ? ArrowUp : ArrowDown;
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      data-move={`${direction}:${trackId}`}
      aria-label={label}
      aria-disabled={atEnd}
      className={cn(BUTTON_SIZE, atEnd && "opacity-40")}
      onClick={() => {
        if (!atEnd) onMove();
      }}
    >
      <Icon aria-hidden />
    </Button>
  );
}
