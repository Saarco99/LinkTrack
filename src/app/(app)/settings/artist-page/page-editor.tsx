"use client";

import { Tabs } from "@base-ui/react/tabs";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useStepGuard } from "@/app/(app)/campaigns/step-guard";
import { ArtistAvatar } from "@/components/artist-avatar";
import { PreviewPane, ShowPreview, usePhonePreview } from "@/components/phone-preview";
import { askServer } from "@/components/press-notice";
import { Button, buttonVariants } from "@/components/ui/button";
import { newId } from "@/lib/new-id";
import { discardUnsavedWork } from "@/lib/unsaved-work";
import { cn } from "@/lib/utils";
import {
  previewPart,
  readParts,
  standingOf,
  withOpenedLinks,
  type PartDraft,
  type PartErrors,
} from "@/server/domain/artist-page/editor";
import type { PageLook } from "@/server/domain/artist-page/looks";
import { shownParts, type PartKind } from "@/server/domain/artist-page/parts";
import type { ArtistPageView } from "@/server/domain/artist-page/view";
import type { HexColor } from "@/server/domain/color";
import { moveItem } from "@/server/domain/release-order";
import type { PageEditorData } from "@/server/services/artist-page-editor";
import { savePageAction, turnPageAction, type SavePageAnswer } from "./actions";
import { AddressCode } from "./address-code";
import { AddressTab, FixedAddress, type AddressChoice } from "./address-tab";
import { LookTab } from "./look-tab";
import { PagePreview } from "./page-preview";
import { PageStatus } from "./page-status";
import { PartForm, type DraftPicture } from "./part-form";
import { AddPart, PartList } from "./part-list";

const TABS = ["parts", "look", "address"] as const;
type Tab = (typeof TABS)[number];

/** Everything that one press on Save keeps. */
interface Draft {
  look: PageLook;
  accent: HexColor;
  parts: PartDraft[];
  pictures: Record<string, DraftPicture>;
}
type Problem = Exclude<SavePageAnswer, { ok: true } | { error: "links" }>["error"] | "check";

const without = <Value,>(record: Record<string, Value>, key: string): Record<string, Value> =>
  Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));

const savedPicture = (pictureId: string): DraftPicture => ({
  src: `/api/artist-page/picture/${pictureId}`,
  blob: null,
});

function newPart(kind: PartKind, title: string): PartDraft {
  const every = { id: newId(), isOn: true, showFrom: "", hideAfter: "" };
  switch (kind) {
    case "link":
      return { ...every, kind, title, note: "", url: "", standsOut: false, picture: "keep" };
    case "release":
      return { ...every, kind, trackId: "", note: "" };
    case "shows":
      return { ...every, kind, title, shows: [{ date: "", place: "", city: "", url: "" }] };
    case "text":
      return { ...every, kind, title, note: "" };
    case "booking":
      return { ...every, kind, title, email: "" };
    case "listen":
      return { ...every, kind, title };
  }
}

/**
 * The artist's page in one place: what is on it, how it looks and where it
 * is, with the real page beside it. Nothing changes for visitors until Save.
 */
export function PageEditor({
  data,
  now,
  site,
  mustConfirm,
  addressChoice,
  canPlayShorts,
}: {
  data: PageEditorData;
  now: Date;
  site: { host: string; pageUrl: string };
  mustConfirm: boolean;
  addressChoice: AddressChoice;
  /** The artist has the track pool, where the shorts come from. */
  canPlayShorts: boolean;
}) {
  const t = useTranslations("artistPage");
  const format = useFormatter();
  const preview = usePhonePreview();
  const { page, profile, tracks, listenTracks, today } = data;
  const heard = useMemo(() => listenTracks.flatMap((one) => one.heard ?? []), [listenTracks]);
  const [draft, setDraft] = useState<Draft>(() => ({
    look: page.look,
    accent: page.accent,
    parts: data.parts,
    pictures: Object.fromEntries(
      Object.entries(data.pictures).map(([id, pictureId]) => [id, savedPicture(pictureId)]),
    ),
  }));
  /** The draft that is on the server, and which state of the page that was. */
  const [saved, setSaved] = useState(() => ({ draft, version: page.version }));
  const [tab, setTab] = useState<Tab>("parts");
  const [openId, setOpenId] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, PartErrors>>({});
  const [deleted, setDeleted] = useState<{
    part: PartDraft;
    picture: DraftPicture | undefined;
    index: number;
    name: string;
  } | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const [saving, startSaving] = useTransition();
  const [turning, startTurning] = useTransition();
  const isUnsaved = draft !== saved.draft;
  useStepGuard({ guard: () => "go", unsaved: isUnsaved });

  /** The field to go to once it is on the screen. */
  const goTo = useRef<"first" | "wrong" | null>(null);
  const fields = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const to = goTo.current;
    if (to === null) return;
    const field = fields.current?.querySelector<HTMLElement>(
      to === "wrong"
        ? "#part-fields [aria-invalid=true]"
        : "#part-fields :is(input:not([type=file]), select, textarea, [tabindex])",
    );
    if (!field) return;
    goTo.current = null;
    field.focus({ preventScroll: true });
    // The middle of the screen is clear of the header and the bar at the bottom.
    field.scrollIntoView({ block: "center" });
  });

  const change = (values: Partial<Draft>) => {
    setDraft({ ...draft, ...values });
    setProblem(null);
    setJustSaved(false);
  };
  const changePart = (part: PartDraft, values: Partial<Draft> = {}) => {
    const standsOut = part.kind === "link" && part.standsOut;
    change({
      ...values,
      parts: draft.parts.map((one) => {
        if (one.id === part.id) return part;
        // One link stands out. The newest choice wins.
        return standsOut && one.kind === "link" && one.standsOut
          ? { ...one, standsOut: false }
          : one;
      }),
    });
    setErrors((current) => without(current, part.id));
  };
  const changePicture = (part: PartDraft, blob: Blob | null) => {
    if (part.kind !== "link") return;
    const others = without(draft.pictures, part.id);
    changePart(
      { ...part, picture: blob ? "new" : "remove" },
      {
        pictures: blob
          ? { ...others, [part.id]: { src: URL.createObjectURL(blob), blob } }
          : others,
      },
    );
  };

  const trackOf = (part: PartDraft) =>
    (part.kind === "release" && tracks.find((track) => track.trackId === part.trackId)) || null;
  const nameOf = (part: PartDraft): string => {
    const kind = t(`kinds.${part.kind}.name`);
    if (part.kind === "release") return trackOf(part)?.title ?? kind;
    if (part.kind === "text") return part.title.trim() || part.note.trim() || kind;
    return part.title.trim() || kind;
  };
  const aboutOf = (part: PartDraft): string => {
    const standing = standingOf(part, {
      track: trackOf(part),
      hasSound: heard.length > 0,
      today,
      now,
    });
    const kind = t(`kinds.${part.kind}.name`);
    if (standing.is === "shown") return kind === nameOf(part) ? "" : kind;
    const day =
      "day" in standing
        ? format.dateTime(new Date(`${standing.day}T00:00:00Z`), {
            day: "numeric",
            month: "long",
            timeZone: "UTC",
          })
        : "";
    return t("parts.about", { kind, standing: t(`standing.${standing.is}`, { day }) });
  };

  const view = useMemo<ArtistPageView>(
    () => ({
      address: page.address,
      name: profile.name ?? `@${page.address}`,
      line: profile.line,
      picture: profile.picture,
      profiles: profile.profiles,
      look: draft.look,
      accent: draft.accent,
      parts: shownParts(
        draft.parts.map((part) =>
          previewPart(part, {
            picture: draft.pictures[part.id]?.src ?? null,
            heard,
            track:
              (part.kind === "release" && tracks.find((track) => track.trackId === part.trackId)) ||
              null,
          }),
        ),
        { today, now },
      ),
    }),
    [page.address, profile, draft, tracks, heard, today, now],
  );

  const add = (kind: PartKind) => {
    const title =
      kind === "shows" || kind === "booking" || kind === "listen" ? t(`kinds.${kind}.title`) : "";
    const part = newPart(kind, title);
    change({ parts: [...draft.parts, part] });
    setDeleted(null);
    setOpenId(part.id);
    goTo.current = "first";
  };
  const remove = (id: string) => {
    const index = draft.parts.findIndex((part) => part.id === id);
    const part = draft.parts[index];
    if (!part) return;
    setDeleted({ part, index, name: nameOf(part), picture: draft.pictures[id] });
    setOpenId(null);
    change({ parts: draft.parts.filter((one) => one !== part) });
  };
  const undo = () => {
    if (!deleted) return;
    const { part, index, picture } = deleted;
    change({
      parts: draft.parts.toSpliced(index, 0, part),
      pictures: picture ? { ...draft.pictures, [part.id]: picture } : draft.pictures,
    });
    setDeleted(null);
    setOpenId(part.id);
    goTo.current = "first";
  };

  /** Whether the server has the page as it is on the screen. */
  const save = async (): Promise<boolean> => {
    setProblem(null);
    setDeleted(null);
    const showWrong = (wrong: Record<string, PartErrors>) => {
      setErrors(wrong);
      setProblem("check");
      setTab("parts");
      setOpenId(draft.parts.find((part) => wrong[part.id])?.id ?? null);
      goTo.current = "wrong";
    };
    const read = readParts(draft.parts);
    if (!read.ok) {
      showWrong(read.errors);
      return false;
    }
    setErrors({});
    const form = new FormData();
    form.set(
      "page",
      JSON.stringify({
        version: saved.version,
        look: draft.look,
        accent: draft.accent,
        parts: draft.parts,
      }),
    );
    for (const [id, { blob }] of Object.entries(draft.pictures)) {
      if (blob) form.set(`picture:${id}`, blob);
    }
    const result = await askServer(() => savePageAction(form));
    if (!result.reached) return false;
    const answer = result.answer;
    if (!answer.ok) {
      if (answer.error === "links") showWrong(answer.parts);
      else setProblem(answer.error);
      return false;
    }
    for (const { src, blob } of Object.values(draft.pictures)) if (blob) URL.revokeObjectURL(src);
    /** A draft after this save, as it is stored. A picture chosen while it ran is still to be saved. */
    const settled = (current: Draft): Draft => {
      const isSaved = (id: string) => current.pictures[id] === draft.pictures[id];
      return {
        ...current,
        parts: current.parts.map((draftPart) => {
          const part = withOpenedLinks(draftPart, answer.opened);
          return part.kind === "link" && isSaved(part.id) ? { ...part, picture: "keep" } : part;
        }),
        pictures: Object.fromEntries(
          Object.entries(current.pictures).map(([id, picture]) => {
            const pictureId = answer.pictures[id];
            return [id, pictureId && isSaved(id) ? savedPicture(pictureId) : picture];
          }),
        ),
      };
    };
    const now = settled(draft);
    // What was typed while the save ran stays, and is not saved yet.
    setDraft((current) => (current === draft ? now : settled(current)));
    setSaved({ draft: now, version: answer.version });
    setJustSaved(true);
    return true;
  };
  const turn = (isOn: boolean) =>
    startTurning(async () => {
      // What goes public is what the artist has in front of them.
      if (isOn && isUnsaved && !(await save())) return;
      await askServer(() => turnPageAction(isOn));
    });

  const openPart = draft.parts.find((part) => part.id === openId);
  const busy = saving || turning;
  const savedWord =
    page.takenDownReason !== null ? "savedTakenDown" : page.isOn ? "savedOn" : "savedOff";
  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_22.5rem] lg:items-start">
      <div className="flex min-w-0 flex-col gap-6">
        <PageStatus
          isOn={page.isOn}
          takenDownReason={page.takenDownReason}
          url={site.pageUrl}
          numbers={data.numbers}
          playsSomething={draft.parts.some((part) => part.kind === "listen")}
          mustConfirm={mustConfirm}
          pending={turning}
          disabled={busy}
          onTurn={turn}
        />
        <Tabs.Root
          value={tab}
          onValueChange={(value) => setTab(value as Tab)}
          className="flex flex-col gap-6"
        >
          <Tabs.List activateOnFocus className="flex border-b border-border">
            {TABS.map((name) => (
              <Tabs.Tab
                key={name}
                value={name}
                className="-mb-px min-h-11 border-b-2 border-transparent px-4 font-pixel text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-selected:border-primary aria-selected:text-primary"
              >
                {t(`tabs.${name}`)}
              </Tabs.Tab>
            ))}
          </Tabs.List>
          <Tabs.Panel value="parts" className="flex flex-col gap-6 outline-none">
            <div className="flex flex-wrap items-center gap-4 pixel-box border bg-card p-4">
              <ArtistAvatar name={view.name} pictureId={profile.pictureId} size="lg" />
              <div className="min-w-0 flex-1 basis-40">
                <p className="font-medium break-words">
                  <bdi>{view.name}</bdi>
                </p>
                <p className="text-sm text-muted-foreground">{t("profile.from")}</p>
              </div>
              <Link href="/settings/profile" className={buttonVariants({ variant: "outline" })}>
                {t("profile.change")}
              </Link>
            </div>
            <section aria-labelledby="parts-heading" className="flex flex-col items-start gap-3">
              <h2 id="parts-heading" className="font-pixel text-xl">
                {t("parts.heading")}
              </h2>
              {draft.parts.length === 0 && !deleted ? (
                <p className="text-sm text-muted-foreground">{t("parts.empty")}</p>
              ) : null}
              <div ref={fields} className="w-full">
                <PartList
                  parts={draft.parts.map((part) => ({
                    id: part.id,
                    isOn: part.isOn,
                    name: nameOf(part),
                    about: aboutOf(part),
                    hasErrors: errors[part.id] !== undefined,
                  }))}
                  openId={openId}
                  deleted={deleted}
                  onOpen={setOpenId}
                  onSwitch={(id, isOn) => {
                    const part = draft.parts.find((one) => one.id === id);
                    if (part) changePart({ ...part, isOn });
                  }}
                  onMove={(from, to) => change({ parts: moveItem(draft.parts, from, to) })}
                  onDelete={remove}
                  onUndo={undo}
                >
                  {openPart ? (
                    <PartForm
                      key={openPart.id}
                      part={openPart}
                      errors={errors[openPart.id] ?? {}}
                      tracks={tracks}
                      listenTracks={listenTracks}
                      picture={draft.pictures[openPart.id] ?? null}
                      newPictureBytes={Object.entries(draft.pictures).reduce(
                        (sum, [id, { blob }]) =>
                          id === openPart.id ? sum : sum + (blob?.size ?? 0),
                        0,
                      )}
                      onChange={changePart}
                      onPicture={(blob) => changePicture(openPart, blob)}
                    />
                  ) : null}
                </PartList>
              </div>
              <AddPart
                count={draft.parts.length}
                // One is enough: it plays all there is.
                hides={
                  canPlayShorts && !draft.parts.some((part) => part.kind === "listen")
                    ? []
                    : ["listen"]
                }
                onAdd={add}
              />
            </section>
          </Tabs.Panel>
          <Tabs.Panel value="look" className="outline-none">
            <LookTab
              view={view}
              now={now}
              onLook={(look) => change({ look })}
              onAccent={(accent) => change({ accent })}
            />
          </Tabs.Panel>
          <Tabs.Panel value="address" className="outline-none">
            {addressChoice === "open" ? (
              <AddressTab address={page.address} host={site.host} />
            ) : (
              <FixedAddress address={page.address} host={site.host} choice={addressChoice} />
            )}
            <AddressCode
              address={page.address}
              host={site.host}
              isOn={page.isOn && page.takenDownReason === null}
            />
          </Tabs.Panel>
        </Tabs.Root>

        {/* On a computer it stands still when there is nothing to save or to tell. */}
        <div
          data-step-bar
          className={cn(
            "sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom)+var(--dock-space))] z-10 flex flex-wrap items-center gap-3 border-t border-border bg-background py-3 md:bottom-[var(--dock-space)]",
            !isUnsaved && !problem && !justSaved && "lg:static",
            tab === "address" && !isUnsaved && !problem && "hidden",
          )}
        >
          <Button
            type="button"
            size="lg"
            pending={saving}
            disabled={busy || !isUnsaved}
            onClick={() =>
              startSaving(async () => {
                await save();
              })
            }
          >
            {t("save.button")}
          </Button>
          <ShowPreview preview={preview} />
          <p role="status" className="text-sm text-muted-foreground empty:hidden">
            {isUnsaved && !problem ? (
              // On a small phone the button says it, and the bar stays one line high.
              <span className="max-[22.5rem]:sr-only">{t("save.unsaved")}</span>
            ) : null}
            {justSaved && !isUnsaved ? t(`save.${savedWord}`) : null}
          </p>
          {problem ? (
            <div role="alert" className="flex basis-full flex-wrap items-center gap-2 text-sm">
              <p className="text-destructive">{t(`save.errors.${problem}`)}</p>
              {problem === "changed" ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    discardUnsavedWork();
                    window.location.reload();
                  }}
                >
                  {t("save.reload")}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      <PreviewPane preview={preview} label={t("preview")} className="lg:sticky lg:top-8">
        <div className="flex min-h-0 flex-1 flex-col pixel-box border lg:h-[min(46rem,calc(100dvh-4rem-var(--dock-space)))]">
          <PagePreview view={view} now={now} title={t("preview")} className="min-h-0 flex-1" />
        </div>
      </PreviewPane>
    </div>
  );
}
