"use client";

import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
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
 * The dates and the choice of squares. Everything saves as it is picked:
 * there is nothing to lose, because only what Home shows changes.
 */
export function SquareControls({
  squares: savedSquares,
  period: savedPeriod,
  sinceLabel,
  from: savedFrom,
  to: savedTo,
  today,
}: {
  squares: readonly HomeSquareKey[];
  period: HomePeriodKind;
  /** The day of the last "Start from today"; null when it was never pressed. */
  sinceLabel: string | null;
  from: string | null;
  to: string | null;
  /** The artist's local date. */
  today: string;
}) {
  const t = useTranslations("dashboard.squares");
  const id = useId();
  const [period, setPeriod] = useState(savedPeriod);
  const [from, setFrom] = useState(savedFrom ?? "");
  const [to, setTo] = useState(savedTo ?? "");
  const [squares, setSquares] = useState(savedSquares);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [saving, startSaving] = useTransition();

  function save(action: () => Promise<HomeSquaresResult>, done: Notice, undo: () => void) {
    setNotice(null);
    startSaving(async () => {
      const result = await action();
      if (!result.ok) undo();
      setNotice(result.ok ? done : "failed");
    });
  }

  function savePeriod(input: HomePeriodInput, done: Notice = "saved") {
    const before = period;
    setPeriod(input.kind === "restart" ? "since" : input.kind);
    save(
      () => saveHomePeriodAction(input),
      done,
      () => setPeriod(before),
    );
  }

  function pickPeriod(kind: HomePeriodKind) {
    if (kind !== "custom") return savePeriod({ kind });
    // Your own dates count once they are filled in.
    setNotice(null);
    setPeriod(kind);
  }

  function showDates() {
    const input = homePeriodInputSchema.safeParse({ kind: "custom", from, to: to || null });
    if (!input.success) return setNotice("dates");
    savePeriod(input.data);
  }

  function saveSquares(next: readonly HomeSquareKey[], input: readonly HomeSquareKey[] | null) {
    const before = squares;
    setSquares(next);
    save(
      () => saveHomeSquaresAction(input),
      "saved",
      () => setSquares(before),
    );
  }

  const kinds = HOME_PERIOD_KINDS.filter(
    (kind) => kind !== "since" || sinceLabel !== null || period === "since",
  );
  const failed = notice === "failed" || notice === "dates";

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
                ? t("periods.since", { date: sinceLabel ?? today })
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
          onClick={() => setEditing(!editing)}
        >
          {editing ? t("done") : t("edit")}
        </Button>
      </div>

      {period === "custom" ? (
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-from`}>{t("from")}</Label>
            <Input
              id={`${id}-from`}
              type="date"
              value={from}
              max={to || undefined}
              aria-invalid={notice === "dates"}
              aria-describedby={notice === "dates" ? `${id}-notice` : undefined}
              onChange={(event) => setFrom(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-to`}>{t("to")}</Label>
            <Input
              id={`${id}-to`}
              type="date"
              value={to}
              min={from || undefined}
              aria-invalid={notice === "dates"}
              aria-describedby={notice === "dates" ? `${id}-notice` : undefined}
              onChange={(event) => setTo(event.target.value)}
            />
          </div>
          <Button type="button" pending={saving} onClick={showDates}>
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
          {squares.map((square, index) => (
            <div key={index} className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor={`${id}-square-${index}`}>{t("square", { number: index + 1 })}</Label>
              <NativeSelect
                id={`${id}-square-${index}`}
                className="w-full"
                value={square}
                onChange={(event) => {
                  const next = withHomeSquare(squares, index, event.target.value as HomeSquareKey);
                  saveSquares(next, next);
                }}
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
        <Button
          type="button"
          variant="outline"
          className="self-start"
          onClick={() => saveSquares(DEFAULT_HOME_SQUARES, null)}
        >
          {t("reset")}
        </Button>
      </div>
    </div>
  );
}
