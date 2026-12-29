"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import type { AboutArtist } from "@/components/listen/artist-about";
import { FormField, TextareaField } from "@/components/form-field";
import { HoldButton } from "@/components/hold-button";
import { Button, buttonVariants } from "@/components/ui/button";
import { useFirstError } from "@/components/use-first-error";
import { sendByHand } from "@/lib/form";
import { cn } from "@/lib/utils";
import { LINKTRACK_LOOK, shownLogoOf, type SavedLook } from "@/server/domain/listening-look";
import { artistBackdropPath, DEFAULT_STYLE } from "@/server/domain/listening-style";
import {
  MAX_PAGE_VERSIONS,
  PAGE_PARTS,
  PAGE_VERSION_NAME_MAX,
  PAGE_VERSION_ROLES,
  samePageVersion,
  VERSION_STARTS,
  VERSION_WORD_KEYS,
  versionErrorsOf,
  versionForRole,
  versionWordLimits,
  versionWordsSchema,
  wordsOfVersion,
  type PagePart,
  type PageVersion,
  type PageVersionErrors,
  type PageVersionRole,
  type VersionStartId,
  type VersionWordKey,
} from "@/server/domain/page-versions";
import { passingQuestions } from "@/server/domain/page-questions";
import { passingWords, type PageWords } from "@/server/domain/page-words";
import { PreviewPane, ShowPreview, usePhonePreview } from "@/components/phone-preview";
import { LookPreview } from "../look-preview";
import { useDefaultWords } from "../words-editor";
import {
  draftQuestion,
  draftQuestionOf,
  questionInput,
  QuestionsEditor,
  type DraftQuestion,
} from "./questions-editor";
import { deletePageVersionAction, savePageVersionAction, type SaveVersionAnswer } from "./actions";

/** What the artist is typing; an empty box shows the words of the normal page. */
interface Draft {
  name: string;
  roles: readonly PageVersionRole[];
  words: Record<VersionWordKey, string>;
  asksWillPlay: boolean;
  questions: readonly DraftQuestion[];
  hides: readonly PagePart[];
  /** The saved version this began from; null for a new one. */
  base: PageVersion | null;
}

const NORMAL = "normal";
/** The preview's track is made up, and so is its best moment. */
const SAMPLE_MOMENT = "2:15";
const NEW = "new";

type SaveError =
  Exclude<SaveVersionAnswer, { ok: true }>["error"] | "check" | "failed" | "notDeleted";
type Notice = "saved" | "savedForNobody" | "deleted" | "deletedForNobody" | "deleteHint";

const NO_WORDS: Draft["words"] = {
  opening: "",
  preferredVersion: "",
  comment: "",
};
const draftOf = (saved: PageVersion): Draft => ({
  name: saved.name,
  roles: saved.roles,
  words: { ...NO_WORDS, ...saved.words },
  asksWillPlay: saved.asksWillPlay,
  questions: saved.questions.map(draftQuestionOf),
  hides: saved.hides,
  base: saved,
});
const inputOf = ({ name, roles, words, asksWillPlay, questions, hides }: Draft) => ({
  name,
  roles: [...roles],
  words,
  asksWillPlay,
  questions: questions.map(questionInput),
  hides: [...hides],
});

export function VersionsEditor({
  versions,
  normalWords,
  look,
  included,
  artist,
  about,
}: {
  versions: readonly PageVersion[];
  /** The words of the normal page, whether or not the plan shows them. */
  normalWords: PageWords;
  look: SavedLook | null;
  /** The artist's plan shows page versions. */
  included: boolean;
  artist: { name: string; pictureId: string | null };
  /** The end of the page, which a version can leave out. */
  about: AboutArtist;
}) {
  const t = useTranslations("look.versions");
  const tRoles = useTranslations("contacts.roles");
  const choices = useRef<HTMLFieldSetElement>(null);
  const preview = usePhonePreview();
  const [selected, setSelected] = useState<string>(versions[0]?.id ?? NORMAL);
  // Kept per page, so looking at another page loses nothing.
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [errors, setErrors] = useState<PageVersionErrors>({});
  const [result, setResult] = useState<
    { status: "idle" } | { status: "error"; error: SaveError } | { status: Notice }
  >({ status: "idle" });
  const [saving, startSaving] = useTransition();
  const [deleting, startDeleting] = useTransition();
  const busy = saving || deleting;
  const form = useFirstError(result);

  const saved = versions.find(({ id }) => id === selected);
  const draft = drafts[selected] ?? (saved ? draftOf(saved) : null);
  // A version that is gone, such as one deleted in another window, leaves the normal page.
  const current = draft ? selected : NORMAL;
  const hasNew = drafts[NEW] !== undefined;
  const others = versions.filter(({ id }) => id !== selected);
  // New ones, and versions deleted in another window while they were being changed.
  const unsaved = Object.entries(drafts).filter(([key]) => !versions.some(({ id }) => id === key));

  const setDraft = (key: string, next: Draft | null) =>
    setDrafts((all) => {
      const { [key]: old, ...rest } = all;
      if (next) return { ...rest, [key]: next };
      return old ? rest : all;
    });
  const settle = () => {
    setErrors({});
    setResult({ status: "idle" });
  };
  const change = (next: Partial<Draft>) => {
    if (!draft) return;
    settle();
    setDraft(selected, { ...draft, ...next });
  };
  const choose = (key: string) => {
    settle();
    setSelected(key);
  };
  const start = (next: Draft) => {
    settle();
    setDraft(NEW, next);
    setSelected(NEW);
  };
  // The form that had the focus is gone after a page is deleted or not added.
  const backToChoices = () =>
    choices.current?.querySelector<HTMLInputElement>(`input[value=${NORMAL}]`)?.focus();
  const deleted =
    result.status === "deleted" || result.status === "deletedForNobody" ? result.status : null;
  useEffect(() => {
    if (deleted) backToChoices();
  }, [deleted]);

  const save = () => {
    if (!draft || !included) return;
    const wrong = versionErrorsOf(inputOf(draft));
    setErrors(wrong);
    if (Object.keys(wrong).length > 0) {
      setResult({ status: "error", error: "check" });
      return;
    }
    setResult({ status: "idle" });
    const key = selected;
    startSaving(async () => {
      const answer = await savePageVersionAction(
        saved && draft.base ? { id: key, known: inputOf(draftOf(draft.base)) } : null,
        inputOf(draft),
      ).catch(() => ({ ok: false as const, error: "failed" as const }));
      startSaving(() => {
        if (!answer.ok) {
          // What was typed stays. The next press adds it again, or replaces what is shown now.
          setDraft(
            key,
            answer.error === "changed_elsewhere" ? { ...draft, base: answer.saved } : draft,
          );
          setResult({ status: "error", error: answer.error });
          return;
        }
        setDraft(key, null);
        setSelected(answer.id);
        setResult({ status: draft.roles.length > 0 ? "saved" : "savedForNobody" });
      });
    });
  };
  const remove = () => {
    const key = selected;
    const forNobody = saved?.roles.length === 0;
    startDeleting(async () => {
      const done = await deletePageVersionAction(key).then(
        () => true,
        () => false,
      );
      startDeleting(() => {
        if (!done) {
          setResult({ status: "error", error: "notDeleted" });
          return;
        }
        setDraft(key, null);
        setSelected(NORMAL);
        setResult({ status: forNobody ? "deletedForNobody" : "deleted" });
      });
    });
  };

  const forWhom = (roles: readonly PageVersionRole[]) =>
    roles.length > 0 ? roles.map((role) => tRoles(role)).join(", ") : t("choices.nobody");
  const deleteHint = t("delete.hint", { seen: String((saved?.roles.length ?? 0) > 0) });
  const style = look?.style ?? DEFAULT_STYLE;

  return (
    <div className="flex min-w-0 flex-col gap-8">
      <fieldset ref={choices} disabled={busy} className="flex min-w-0 flex-col gap-3">
        <legend className="mb-3 font-pixel text-xl">{t("choices.heading")}</legend>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <PageChoice
            value={NORMAL}
            name={t("choices.normal")}
            detail={t("choices.everyoneElse")}
            checked={current === NORMAL}
            onChoose={choose}
          />
          {versions.map((version) => {
            const own = drafts[version.id];
            return (
              <PageChoice
                key={version.id}
                value={version.id}
                name={version.name}
                detail={forWhom(version.roles)}
                note={
                  own && !samePageVersion(inputOf(own), version) ? t("choices.changed") : undefined
                }
                checked={current === version.id}
                onChoose={choose}
              />
            );
          })}
          {unsaved.map(([key, own]) => (
            <PageChoice
              key={key}
              value={key}
              name={own.name.trim() || t("choices.new")}
              detail={forWhom(own.roles)}
              note={t("choices.notSaved")}
              checked={current === key}
              onChoose={choose}
            />
          ))}
        </div>
        {hasNew ? null : versions.length >= MAX_PAGE_VERSIONS ? (
          <p className="text-sm text-muted-foreground">
            {t("starts.full", { max: MAX_PAGE_VERSIONS })}
          </p>
        ) : (
          <VersionStarts versions={versions} onStart={start} />
        )}
        <p role="status" className="text-sm text-success empty:hidden">
          {deleted ? t(deleted) : null}
        </p>
      </fieldset>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_22.5rem] lg:items-start">
        {draft ? (
          <form
            ref={form}
            noValidate
            action={save}
            onSubmit={(event) => sendByHand(event, save)}
            aria-labelledby="version-heading"
            className="flex min-w-0 flex-col gap-6"
          >
            <h2 id="version-heading" className="font-pixel text-xl wrap-anywhere">
              {draft.name.trim() || t("choices.new")}
            </h2>
            <FormField
              // Another page is another set of boxes, so the first one takes the focus.
              key={current}
              id="version-name"
              label={t("name.label")}
              hint={t("name.hint")}
              value={draft.name}
              maxLength={PAGE_VERSION_NAME_MAX}
              error={errors.name ? t(`errors.${errors.name}`) : undefined}
              autoComplete="off"
              autoFocus={current === NEW}
              disabled={busy}
              onChange={(event) => change({ name: event.currentTarget.value })}
            />
            <RoleChoice
              roles={draft.roles}
              others={others}
              disabled={busy}
              onChange={(roles) => change({ roles })}
            />
            <VersionWordFields
              words={draft.words}
              normalWords={normalWords}
              errors={errors}
              disabled={busy}
              onChange={(words) => change({ words })}
            />
            <QuestionsEditor
              key={`questions ${current}`}
              asksWillPlay={draft.asksWillPlay}
              questions={draft.questions}
              errors={errors}
              disabled={busy}
              onChange={change}
            />
            <PartsChoice
              hides={draft.hides}
              disabled={busy}
              onChange={(hides) => change({ hides })}
            />
            <div className="flex flex-col gap-4 border-t border-border pt-6">
              <div className="flex flex-wrap items-center gap-3">
                {/* Without the plan nothing can be saved, so no button says it can. */}
                {included ? (
                  <Button type="submit" size="lg" pending={saving} disabled={busy}>
                    {saving ? t("saving") : t("save")}
                  </Button>
                ) : null}
                {saved ? (
                  <HoldButton
                    variant="ghost"
                    pending={deleting}
                    disabled={busy}
                    hint={deleteHint}
                    question={t("delete.confirm", { seen: String(saved.roles.length > 0) })}
                    onShortPress={() => setResult({ status: "deleteHint" })}
                    onHold={remove}
                  >
                    {t("delete.button")}
                  </HoldButton>
                ) : (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      choose(NORMAL);
                      setDraft(selected, null);
                      backToChoices();
                    }}
                  >
                    {t("discard")}
                  </Button>
                )}
              </div>
              <p role="status" className="text-sm text-muted-foreground empty:hidden">
                {result.status === "saved" || result.status === "savedForNobody" ? (
                  <span className="text-success">{t(result.status)}</span>
                ) : result.status === "deleteHint" ? (
                  deleteHint
                ) : null}
              </p>
              {result.status !== "error" ? null : result.error === "changed_elsewhere" ? (
                <div role="alert" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                  <p className="text-signal">{t("errors.changed_elsewhere")}</p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      settle();
                      setDraft(selected, null);
                      // The button goes away with the text.
                      form.current?.querySelector<HTMLElement>("input")?.focus();
                    }}
                  >
                    {t("useSaved")}
                  </Button>
                </div>
              ) : (
                <p role="alert" className="text-sm text-destructive">
                  {t(`errors.${result.error === "invalid" ? "check" : result.error}`)}
                </p>
              )}
              {included ? null : (
                <p className="text-sm text-muted-foreground">{t("onlyPreview")}</p>
              )}
            </div>
            <ShowPreview preview={preview} sticky />
          </form>
        ) : (
          <section aria-labelledby="normal-heading" className="flex min-w-0 flex-col gap-3">
            <h2 id="normal-heading" className="font-pixel text-xl">
              {t("choices.normal")}
            </h2>
            <p className="max-w-prose text-sm">{t("normal.body")}</p>
            <Link
              href="/settings/look"
              className={buttonVariants({ variant: "outline", className: "self-start" })}
            >
              {t("normal.link")}
            </Link>
            <ShowPreview preview={preview} sticky />
          </section>
        )}
        <PreviewPane preview={preview} label={t("preview")} className="lg:sticky lg:top-8">
          <section aria-labelledby="version-preview" className="flex min-w-0 flex-col gap-3">
            <h2 id="version-preview" className="font-pixel text-xl">
              {t("preview")}
            </h2>
            <LookPreview
              look={look ?? LINKTRACK_LOOK}
              logo={shownLogoOf(look)}
              artist={artist}
              extras={{
                font: style.font,
                backdrop: style.backdrop.kind,
                pictureSrc:
                  style.backdrop.kind === "picture"
                    ? artistBackdropPath(style.backdrop.picture.id)
                    : null,
                // Of words still being typed, the ones that pass.
                words: draft
                  ? wordsOfVersion(
                      normalWords,
                      passingWords(versionWordsSchema, VERSION_WORD_KEYS, draft.words),
                    )
                  : normalWords,
                asksWillPlay: draft?.asksWillPlay,
                questions: draft ? passingQuestions(draft.questions.map(questionInput)) : [],
                hides: draft?.hides,
                about,
                highlight: SAMPLE_MOMENT,
              }}
            />
          </section>
        </PreviewPane>
      </div>
    </div>
  );
}

/** One page to look at or change, as a radio button the size of a box. */
function PageChoice({
  value,
  name,
  detail,
  note,
  checked,
  onChoose,
}: {
  value: string;
  name: string;
  /** Who gets it. */
  detail: string;
  note?: string;
  checked: boolean;
  onChoose: (value: string) => void;
}) {
  const id = `page-choice-${value}`;
  return (
    <div className="flex min-w-0">
      <input
        id={id}
        type="radio"
        name="page-choice"
        value={value}
        checked={checked}
        onChange={() => onChoose(value)}
        className="peer sr-only"
      />
      <label
        htmlFor={id}
        className={cn(
          "flex w-full min-w-0 cursor-pointer flex-col gap-1 px-4 py-3 peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50",
          checked ? "pixel-box-lit" : "pixel-box border",
        )}
      >
        <span className="font-pixel text-base wrap-anywhere">{name}</span>
        <span className="text-sm text-muted-foreground">{detail}</span>
        {note ? <span className="text-xs text-primary-ink">{note}</span> : null}
      </label>
    </div>
  );
}

/** The ready-made starts whose role is still free, and an empty one. */
function VersionStarts({
  versions,
  onStart,
}: {
  versions: readonly PageVersion[];
  onStart: (draft: Draft) => void;
}) {
  const t = useTranslations("look.versions.starts");
  const wordsOf = (id: VersionStartId): Draft["words"] => ({
    opening: t(`${id}.opening`),
    preferredVersion: t(`${id}.preferredVersion`),
    comment: "",
  });
  return (
    <div role="group" aria-labelledby="version-starts" className="flex flex-col gap-3 pt-2">
      <p id="version-starts" className="text-sm">
        {t("heading")}
      </p>
      <div className="flex flex-wrap gap-2">
        {VERSION_STARTS.filter(({ role }) => versionForRole(versions, role) === null).map(
          ({ id, role, asksWillPlay, questions }) => (
            <Button
              key={id}
              type="button"
              variant="outline"
              onClick={() =>
                onStart({
                  name: t(`${id}.name`),
                  roles: [role],
                  words: wordsOf(id),
                  asksWillPlay,
                  questions: questions.map(({ text, kind }) => draftQuestion(kind, t(text))),
                  hides: [],
                  base: null,
                })
              }
            >
              {t(`${id}.button`)}
            </Button>
          ),
        )}
        <Button
          type="button"
          variant="ghost"
          onClick={() =>
            onStart({
              name: "",
              roles: [],
              words: NO_WORDS,
              asksWillPlay: true,
              questions: [],
              hides: [],
              base: null,
            })
          }
        >
          {t("empty")}
        </Button>
      </div>
    </div>
  );
}

/** Who gets the page. A role on another version cannot be ticked, and says where it is. */
function RoleChoice({
  roles,
  others,
  disabled,
  onChange,
}: {
  roles: readonly PageVersionRole[];
  others: readonly PageVersion[];
  disabled: boolean;
  onChange: (roles: PageVersionRole[]) => void;
}) {
  const t = useTranslations("look.versions.roles");
  const tRoles = useTranslations("contacts.roles");
  return (
    <fieldset
      disabled={disabled}
      aria-describedby="version-roles-hint"
      className="flex min-w-0 flex-col gap-3"
    >
      <legend className="mb-1 text-sm font-medium">{t("heading")}</legend>
      <p id="version-roles-hint" className="text-xs text-muted-foreground">
        {t("hint")}
      </p>
      <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
        {PAGE_VERSION_ROLES.map((role) => {
          const holder = versionForRole(others, role);
          const chosen = roles.includes(role);
          return (
            <label
              key={role}
              className={cn(
                "flex min-h-11 min-w-0 items-center gap-3 text-sm",
                holder && !chosen ? "text-muted-foreground" : "cursor-pointer",
              )}
            >
              <input
                type="checkbox"
                checked={chosen}
                // Ticked and on another page (saved in another window): it can still be taken off.
                disabled={holder !== null && !chosen}
                onChange={() =>
                  onChange(
                    PAGE_VERSION_ROLES.filter((own) =>
                      own === role ? !chosen : roles.includes(own),
                    ),
                  )
                }
                className="size-5 shrink-0 accent-primary-ink"
              />
              <span className="min-w-0 wrap-anywhere">
                {tRoles(role)}
                {holder ? (
                  <span className="block text-xs">{t("taken", { name: holder.name })}</span>
                ) : null}
              </span>
            </label>
          );
        })}
      </div>
      <p role="status" className="text-sm text-muted-foreground empty:hidden">
        {roles.length === 0 ? t("nobody") : null}
      </p>
    </fieldset>
  );
}

/** What the page shows besides the words. Ticked is shown, as on the normal page. */
function PartsChoice({
  hides,
  disabled,
  onChange,
}: {
  hides: readonly PagePart[];
  disabled: boolean;
  onChange: (hides: PagePart[]) => void;
}) {
  const t = useTranslations("look.versions.parts");
  return (
    <fieldset
      disabled={disabled}
      aria-describedby="version-parts-hint"
      className="flex min-w-0 flex-col gap-2"
    >
      <legend className="mb-1 font-pixel text-xl">{t("heading")}</legend>
      <p id="version-parts-hint" className="text-sm text-muted-foreground">
        {t("hint")}
      </p>
      {PAGE_PARTS.map((part) => (
        <label key={part} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={!hides.includes(part)}
            onChange={(event) =>
              onChange(
                PAGE_PARTS.filter((own) =>
                  own === part ? !event.target.checked : hides.includes(own),
                ),
              )
            }
            className="size-5 shrink-0 accent-primary-ink"
          />
          {t(part)}
        </label>
      ))}
    </fieldset>
  );
}

function VersionWordFields({
  words,
  normalWords,
  errors,
  disabled,
  onChange,
}: {
  words: Draft["words"];
  normalWords: PageWords;
  errors: PageVersionErrors;
  disabled: boolean;
  onChange: (words: Draft["words"]) => void;
}) {
  const t = useTranslations("look.versions");
  const defaults = useDefaultWords();
  const field = (key: VersionWordKey, hint?: string) => {
    const error = errors[key];
    const limit = t("words.limit", { max: versionWordLimits[key] });
    return {
      id: `version-${key}`,
      label: t(`words.fields.${key}`),
      value: words[key],
      maxLength: versionWordLimits[key],
      hint: hint ? `${hint} ${limit}` : limit,
      error: error ? t(`errors.${error}`) : undefined,
      autoComplete: "off",
    };
  };
  const usual = (key: Exclude<VersionWordKey, "opening">): ReactNode => (
    <FormField
      {...field(key)}
      placeholder={normalWords[key] ?? defaults[key]}
      onChange={(event) => onChange({ ...words, [key]: event.currentTarget.value })}
    />
  );
  return (
    <fieldset disabled={disabled} className="flex min-w-0 flex-col gap-4">
      <legend className="mb-1 font-pixel text-xl">{t("words.heading")}</legend>
      <p className="text-sm text-muted-foreground">{t("words.hint")}</p>
      <div className="grid min-w-0 gap-4 pixel-box border p-4">
        <TextareaField
          {...field("opening", t("words.openingHint"))}
          rows={2}
          // It is shown as one line of text, so Enter and pasted lines become spaces.
          onChange={(event) =>
            onChange({ ...words, opening: event.currentTarget.value.replace(/\s*\n\s*/g, " ") })
          }
        />
        {usual("preferredVersion")}
        {usual("comment")}
      </div>
      <p className="text-xs text-muted-foreground">{t("words.stars")}</p>
    </fieldset>
  );
}
