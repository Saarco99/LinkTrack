"use client";

import { useTranslations } from "next-intl";
import { unstable_rethrow } from "next/navigation";
import { useId, useOptimistic, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  DEFAULT_HOME_SQUARES,
  HOME_PERIOD_KINDS,
  HOME_SQUARE_KEYS,
  homePeriodInputSchema,
  withHomeSquare,
  type HomePeriodInput,
  type HomePeriodKind,
  type HomeSquareKey,
} from "@/server/domain/home-squares";
import { saveHomePeriodAction, saveHomeSquaresAction, type HomeSquaresResult } from "./actions";

type Notice = "saved" | "restarted" | "failed" | "dates";

/**
 * The dates and the choice of squares. The dates save as they are picked and
 * follow what the server has; the squares are a draft until Save, because on
 * some systems the arrow keys pick every option on the way to the wanted one.
 */
export function SquareControls({
  squares: savedSquares,
  period: savedPeriod,
  sinceLabel,
  from: savedFrom,
  to: savedTo,
}: {
  squares: readonly HomeSquareKey[];
  period: HomePeriodKind;
  /** When "Start from today" was last pressed; null when it never was. */
  sinceLabel: string | null;
  from: string | null;
  to: string | null;
}) {
  const t = useTranslations("dashboard.squares");
  const id = useId();
  // Falls back to the saved period by itself when a save fails.
  const [shownPeriod, showPeriod] = useOptimistic(savedPeriod);
  /** "Your own dates" is picked, and counts once the dates are filled in. */
  const [choosingDates, setChoosingDates] = useState(false);
  const [from, setFrom] = useState(savedFrom ?? "");
  const [to, setTo] = useState(savedTo ?? "");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(savedSquares);
  /** The squares when a select got focus: swaps start from these, not from options passed by. */
  const [beforePick, setBeforePick] = useState(savedSquares);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [saving, startSaving] = useTransition();
  const period = choosingDates ? "custom" : shownPeriod;

  async function save(action: Promise<HomeSquaresResult>, done: Notice): Promise<boolean> {
    let ok = false;
    try {
      ({ ok } = await action);
    } catch (error) {
      // A redirect to sign-in is not a failure; a lost connection is.
      unstable_rethrow(error);
    }
    setNotice(ok ? done : "failed");
    return ok;
  }

  function savePeriod(input: HomePeriodInput, done: Notice = "saved") {
    setNotice(null);
    if (input.kind !== "custom") setChoosingDates(false);
    startSaving(async () => {
      showPeriod(input.kind === "restart" ? "since" : input.kind);
      const ok = await save(saveHomePeriodAction(input), done);
      if (ok && input.kind === "custom") setChoosingDates(false);
    });
  }

  function pickPeriod(kind: HomePeriodKind) {
    if (kind !== "custom") return savePeriod({ kind });
    setNotice(null);
    setChoosingDates(true);
  }

  function showDates() {
    const input = homePeriodInputSchema.safeParse({ kind: "custom", from, to: to || null });
    if (!input.success) return setNotice("dates");
    savePeriod(input.data);
  }

  function toggleEditor() {
    // Another tab or device may have changed them since the page opened.
    if (!editing) setDraft(savedSquares);
    setEditing(!editing);
  }

  function saveSquares(input: readonly HomeSquareKey[] | null) {
    setNotice(null);
    startSaving(async () => {
      await save(saveHomeSquaresAction(input), "saved");
    });
  }

  const kinds = HOME_PERIOD_KINDS.filter(
    (kind) => kind !== "since" || sinceLabel !== null || period === "since",
  );
  const failed = notice === "failed" || notice === "dates";
  const wrongOrder = notice === "dates" && from !== "" && to !== "";
  const fromIsWrong = wrongOrder || (notice === "dates" && from === "");

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor={`${id}-period`}>{t("showing")}</Label>
        <NativeSelect
          id={`${id}-period`}
          value={period}
          onChange={(event) => pickPeriod(event.target.value as HomePeriodKind)}
        >
          {kinds.map((kind) => (
            <NativeSelectOption key={kind} value={kind}>
              {kind === "since"
                ? sinceLabel === null
                  ? t("restart")
                  : t("periods.since", { date: sinceLabel })
                : t(`periods.${kind}`)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <Button
          type="button"
          variant="outline"
          onClick={() => savePeriod({ kind: "restart" }, "restarted")}
        >
          {t("restart")}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="sm:ms-auto"
          aria-expanded={editing}
          aria-controls={`${id}-editor`}
          onClick={toggleEditor}
        >
          {editing ? t("close") : t("edit")}
        </Button>
      </div>

      {period === "custom" ? (
        <div className="grid items-end gap-3 min-[24rem]:grid-cols-2 sm:flex sm:flex-wrap">
          <div className="flex min-w-0 flex-col gap-1.5 sm:min-w-40">
            <Label htmlFor={`${id}-from`}>{t("from")}</Label>
            <Input
              id={`${id}-from`}
              type="date"
              value={from}
              max={to || undefined}
              aria-invalid={fromIsWrong}
              aria-describedby={fromIsWrong ? `${id}-notice` : undefined}
              onChange={(event) => setFrom(event.target.value)}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5 sm:min-w-40">
            <Label htmlFor={`${id}-to`}>{t("to")}</Label>
            <Input
              id={`${id}-to`}
              type="date"
              value={to}
              min={from || undefined}
              aria-invalid={wrongOrder}
              aria-describedby={wrongOrder ? `${id}-notice` : undefined}
              onChange={(event) => setTo(event.target.value)}
            />
          </div>
          <Button type="button" className="justify-self-start" pending={saving} onClick={showDates}>
            {t("showDates")}
          </Button>
        </div>
      ) : null}

      <p role="status" className="text-sm text-muted-foreground empty:sr-only">
        {notice && !failed ? t(`notices.${notice}`) : null}
      </p>
      {failed ? (
        <p id={`${id}-notice`} role="alert" className="text-sm text-destructive">
          {t(`notices.${notice}`)}
        </p>
      ) : null}

      <div
        id={`${id}-editor`}
        hidden={!editing}
        className="flex flex-col gap-3 pixel-box border bg-card p-4 [&[hidden]]:hidden"
      >
        <p className="text-sm text-muted-foreground">{t("editIntro")}</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {draft.map((square, index) => (
            <div key={index} className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor={`${id}-square-${index}`}>{t("square", { number: index + 1 })}</Label>
              <NativeSelect
                id={`${id}-square-${index}`}
                className="w-full"
                value={square}
                onFocus={() => setBeforePick(draft)}
                onChange={(event) =>
                  setDraft(withHomeSquare(beforePick, index, event.target.value as HomeSquareKey))
                }
              >
                {HOME_SQUARE_KEYS.map((key) => (
                  <NativeSelectOption key={key} value={key}>
                    {t(`names.${key}`)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" pending={saving} onClick={() => saveSquares(draft)}>
            {t("save")}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setDraft(DEFAULT_HOME_SQUARES);
              saveSquares(null);
            }}
          >
            {t("reset")}
          </Button>
        </div>
      </div>
    </div>
  );
}
