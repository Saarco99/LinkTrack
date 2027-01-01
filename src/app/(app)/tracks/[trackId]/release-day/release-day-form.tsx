"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { FormError } from "@/components/form-error";
import { CheckboxField, FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { useFirstError } from "@/components/use-first-error";
import { idleFormState, type FormAction } from "@/lib/form";
import { MAX_RELEASE_LINKS, RELEASE_LABEL_MAX, storeNameOf } from "@/server/domain/release-day";

import type { ListenersOffer } from "@/server/services/pool-out-now";
import type { ReleaseDayFormState } from "./actions";

export type ReleaseDayFormValues = Record<string, string>;

/**
 * Release day: the date and up to four public links, in the order of their
 * buttons. A blank name is filled from the address. A date that has begun puts
 * the track out, so the server asks first and the form shows the question.
 */
export function ReleaseDayForm({
  action,
  initial,
  track,
  today,
  isOut,
  listeners,
  notice,
}: {
  action: FormAction<ReleaseDayFormState>;
  initial: ReleaseDayFormValues;
  track: string;
  /** The artist's today, as YYYY-MM-DD. */
  today: string;
  /** The track is out already: saving changes the date or the links only. */
  isOut: boolean;
  /** Null for a track that was never in the pool: nothing to ask. */
  listeners: ListenersOffer | null;
  /** The very words that these listeners get. */
  notice: ReactNode;
}) {
  const t = useTranslations("tracks.releaseDay.form");
  const errorText = useErrorText();
  const [state, formAction, pending] = useServerAction<ReleaseDayFormState>(action, idleFormState);
  const form = useFirstError(state);
  const value = (name: string) =>
    state.status === "error" || state.status === "confirm"
      ? (state.values[name] ?? "")
      : (initial[name] ?? "");
  const [date, setDate] = useState(value("releaseDate"));
  const [declined, setDeclined] = useState<ReleaseDayFormState | null>(null);
  // Another date, or "Not yet", takes the question away.
  const asked =
    state.status === "confirm" && state !== declined && state.values.releaseDate === date
      ? state
      : null;
  const putsOut = !isOut && date !== "" && date <= today;
  const question = useRef<HTMLParagraphElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  // "Not yet" goes away with the question.
  useEffect(() => {
    if (declined) saveButton.current?.focus();
  }, [declined]);
  useEffect(() => {
    if (!asked) return;
    question.current?.focus({ preventScroll: true });
    // The whole question with its two buttons, not only its first line.
    question.current?.parentElement?.scrollIntoView({ block: "center" });
  }, [asked]);
  const error = (name: string) =>
    state.status === "error" ? errorText(state.fieldErrors[name]) : undefined;

  return (
    <form ref={form} action={formAction} className="flex flex-col gap-6" noValidate>
      <FormError message={state.status === "error" ? (errorText(state.formError) ?? null) : null} />
      <FormField
        id="releaseDate"
        label={t("date")}
        hint={t("dateHint")}
        type="date"
        required
        value={date}
        onChange={(event) => setDate(event.currentTarget.value)}
        error={error("releaseDate")}
      />
      <fieldset className="flex flex-col gap-4">
        <legend className="font-pixel text-lg">{t("linksLegend")}</legend>
        <p className="text-sm text-muted-foreground">{t("linksHint")}</p>
        {Array.from({ length: MAX_RELEASE_LINKS }, (_, index) => (
          <LinkRow
            key={index}
            row={index + 1}
            url={value(`url${index + 1}`)}
            label={value(`label${index + 1}`)}
            urlError={error(`url${index + 1}`)}
            labelError={error(`label${index + 1}`)}
          />
        ))}
      </fieldset>
      {listeners ? (
        <TellListeners
          offer={listeners}
          ticked={
            state.status === "error" || state.status === "confirm"
              ? value("tellListeners") !== ""
              : listeners.agreed
          }
          notice={notice}
          isOutThen={date !== "" && date <= today}
        />
      ) : null}
      {/* Off while the question is open, so Enter in a field never answers it. */}
      <Button
        ref={saveButton}
        type="submit"
        pending={pending && !asked}
        disabled={pending || asked !== null}
        className="self-start"
      >
        {t(pending ? "saving" : putsOut ? "putOut" : "save")}
      </Button>
      {asked ? (
        <div
          role="group"
          aria-labelledby="put-out-question"
          aria-describedby="put-out-what"
          className="flex flex-col gap-3 pixel-box border border-signal bg-card p-4"
        >
          <p
            id="put-out-question"
            ref={question}
            tabIndex={-1}
            aria-describedby="put-out-what"
            className="font-medium outline-none"
          >
            {t("ask.question", { track })}
          </p>
          <div id="put-out-what" className="flex flex-col gap-3 text-sm">
            <p>{t("ask.what")}</p>
            {asked.waiting > 0 ? (
              <p className="text-signal">{t("ask.waiting", { count: asked.waiting })}</p>
            ) : null}
            {asked.listeners > 0 ? <p>{t("ask.listeners", { count: asked.listeners })}</p> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" name="confirmed" value={date} pending={pending}>
              {t("ask.yes")}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => setDeclined(asked)}
            >
              {t("ask.no")}
            </Button>
          </div>
        </div>
      ) : null}
    </form>
  );
}

/**
 * Whether people in the track pool hear that it is out: off until the artist
 * says so, with how many they are and the very words they read.
 */
function TellListeners({
  offer,
  ticked,
  notice,
  isOutThen,
}: {
  offer: ListenersOffer;
  ticked: boolean;
  notice: ReactNode;
  isOutThen: boolean;
}) {
  const t = useTranslations("tracks.releaseDay.form.listeners");
  const { told, listeners: count } = offer;
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-3 font-pixel text-lg">{t("title")}</legend>
      <input type="hidden" name="asksAboutListeners" value="yes" />
      <CheckboxField
        id="tellListeners"
        label={t("label")}
        value="yes"
        defaultChecked={ticked}
        aria-describedby="tell-listeners-what"
      />
      <div id="tell-listeners-what" className="flex flex-col gap-3 text-sm text-muted-foreground">
        <p>
          {told ? t("told", { count: told }) : t("count", { count })}{" "}
          {told ? null : !isOutThen ? t("ahead") : count > 0 ? t("now", { count }) : null}
        </p>
        <p className="border-s-2 ps-3 wrap-anywhere text-foreground">{notice}</p>
        <p>
          {t("buttons")} {t("off")}
        </p>
      </div>
    </fieldset>
  );
}

function LinkRow({
  row,
  url,
  label,
  urlError,
  labelError,
}: {
  row: number;
  url: string;
  label: string;
  urlError: string | undefined;
  labelError: string | undefined;
}) {
  const t = useTranslations("tracks.releaseDay.form");
  const [typed, setTyped] = useState(url);
  const suggested = storeNameOf(typed.trim()) ?? t("listen");
  return (
    <div className="grid gap-3 border-s-2 border-border ps-3 sm:grid-cols-[2fr_1fr]">
      <FormField
        id={`url${row}`}
        label={t("url", { number: row })}
        type="url"
        inputMode="url"
        dir="ltr"
        placeholder="https://"
        defaultValue={url}
        error={urlError}
        onChange={(event) => setTyped(event.currentTarget.value)}
      />
      <FormField
        id={`label${row}`}
        label={t("label", { number: row })}
        hint={t("labelHint")}
        maxLength={RELEASE_LABEL_MAX}
        placeholder={suggested}
        defaultValue={label}
        error={labelError}
      />
    </div>
  );
}
