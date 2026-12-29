"use client";

import { Dialog } from "@base-ui/react/dialog";
import { Clock } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { WheelPicker } from "@/components/ui/wheel-picker";
import { numbers } from "@/lib/wheel";
import {
  delayMinutes,
  delayParts,
  delayText,
  SEND_DELAY_STEP_MINUTES,
  startDelay,
} from "@/server/domain/send-delay";
import { dialogClass } from "../../step-guard";

const HOUR = 60;
const QUICK = [HOUR, 3 * HOUR, 8 * HOUR, 24 * HOUR];
const DAYS = numbers(0, 6);
const HOURS = numbers(0, 23);
const MINUTES = numbers(0, 60 - SEND_DELAY_STEP_MINUTES, SEND_DELAY_STEP_MINUTES);
/** A list this short is read faster than searched. */
const SEARCH_FROM = 8;

export interface LaterPerson {
  messageId: string;
  name: string;
  delayMinutes: number | null;
  /** Approved already, so a delay counts from now. */
  approved: boolean;
  /** Their own zone; null when it is unknown. */
  timeZone: string | null;
}

/**
 * "Send later": how long after the approval an email goes out, for everyone,
 * some people, or the one person whose message this is.
 */
export function SendLater({
  people,
  action,
  one = false,
  artistTimeZone,
  hasByHand = false,
  morningOn,
}: {
  /** Whoever gets an email that has not gone out. */
  people: readonly LaterPerson[];
  action: (
    messageIds: readonly string[],
    delayMinutes: number | null,
  ) => Promise<{ ok: boolean; changed: number }>;
  /** Inside one message, where nobody has to be picked. */
  one?: boolean;
  /** Null means the artist never chose one: then the device's zone is used. */
  artistTimeZone: string | null;
  /** The campaign also has messages that the artist sends. */
  hasByHand?: boolean;
  morningOn: boolean;
}) {
  const t = useTranslations("campaigns.review.later");
  const format = useFormatter();
  const id = useId();
  const [openedAt, setOpenedAt] = useState<Date | null>(null);
  const [delay, setDelay] = useState(HOUR);
  const [some, setSome] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [search, setSearch] = useState("");
  const [result, setResult] = useState<"idle" | "saved" | "partly" | "none" | "error">("idle");
  const [pending, startTransition] = useTransition();

  const [first] = people;
  if (!first) return null;
  const later = people.filter((person) => person.delayMinutes !== null);
  const chosen = some ? people.filter((person) => picked.has(person.messageId)) : people;
  const parts = delayParts(delay);
  const words = (minutes: number) => delayText(minutes, t);
  const at = openedAt && new Date(openedAt.getTime() + delay * 60_000);
  const clock = (timeZone: string) =>
    at
      ? format.dateTime(at, { weekday: "short", hour: "2-digit", minute: "2-digit", timeZone })
      : "";

  function open() {
    setDelay(startDelay(people.map((person) => person.delayMinutes)));
    setPicked(new Set(later.map((person) => person.messageId)));
    setSome(later.length > 0 && later.length < people.length);
    setSearch("");
    setResult("idle");
    setOpenedAt(new Date());
  }

  function save(minutes: number | null) {
    startTransition(async () => {
      const saved = await action(
        chosen.map((person) => person.messageId),
        minutes,
      );
      if (!saved.ok) return setResult("error");
      setResult(saved.changed === 0 ? "none" : saved.changed < chosen.length ? "partly" : "saved");
      setOpenedAt(null);
    });
  }

  const wanted = search.trim().toLocaleLowerCase();
  const shown = people.filter((person) => person.name.toLocaleLowerCase().includes(wanted));

  return (
    <div className={one ? "contents" : "flex flex-wrap items-center gap-x-3 gap-y-1"}>
      <Button type="button" variant="outline" aria-haspopup="dialog" onClick={open}>
        <Clock aria-hidden />
        {one && first.delayMinutes !== null
          ? t("change", { delay: words(first.delayMinutes) })
          : t("button")}
      </Button>
      {one ? null : (
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          {later.length > 0 ? t("some", { count: later.length }) : t("hint")}
        </p>
      )}
      <p role="status" className={one ? "text-xs empty:hidden" : "w-full text-xs empty:hidden"}>
        {result === "saved" ? (
          <span className="text-success">{t("saved")}</span>
        ) : result === "partly" ? (
          <span className="text-signal">{t("partly")}</span>
        ) : result === "none" ? (
          <span className="text-signal">{t("tooLate")}</span>
        ) : null}
      </p>

      <Dialog.Root
        open={openedAt !== null}
        onOpenChange={(next) => (next ? open() : setOpenedAt(null))}
      >
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/70" />
          <Dialog.Popup className={dialogClass}>
            <Dialog.Title className="font-pixel text-xl wrap-anywhere">
              {one ? t("titleOne", { name: first.name }) : t("title")}
            </Dialog.Title>
            <Dialog.Description className="text-sm text-muted-foreground">
              {t("text")}
            </Dialog.Description>

            {one || people.length === 1 ? null : (
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-sm font-medium">{t("who")}</legend>
                {[false, true].map((value) => (
                  <label key={String(value)} className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name={`${id}-who`}
                      checked={some === value}
                      onChange={() => setSome(value)}
                      className="size-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-ring"
                    />
                    {value ? t("onlySome") : t("everyone", { count: people.length })}
                  </label>
                ))}
              </fieldset>
            )}
            {some ? (
              <div className="flex flex-col gap-2">
                {people.length >= SEARCH_FROM ? (
                  <Input
                    type="search"
                    value={search}
                    aria-label={t("search")}
                    placeholder={t("search")}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                ) : null}
                <ul className="max-h-44 shrink-0 divide-y divide-border overflow-y-auto overscroll-contain border">
                  {shown.map((person) => (
                    <li key={person.messageId}>
                      <label className="flex min-h-11 items-center gap-2 px-3 py-1 text-sm">
                        <input
                          type="checkbox"
                          checked={picked.has(person.messageId)}
                          onChange={(event) => {
                            const next = new Set(picked);
                            if (event.target.checked) next.add(person.messageId);
                            else next.delete(person.messageId);
                            setPicked(next);
                          }}
                          className="size-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-ring"
                        />
                        <span className="min-w-0 flex-1 wrap-anywhere">{person.name}</span>
                        {person.timeZone ? (
                          <span className="shrink-0 text-xs text-muted-foreground">
                            {t("theirs", { time: clock(person.timeZone) })}
                          </span>
                        ) : null}
                      </label>
                    </li>
                  ))}
                  {shown.length === 0 ? (
                    <li className="px-3 py-2 text-sm text-muted-foreground">{t("nobody")}</li>
                  ) : null}
                </ul>
              </div>
            ) : null}

            <WheelPicker
              label={t("wheel")}
              className="shrink-0"
              columns={[
                {
                  id: "days",
                  label: t("wheelDays"),
                  unit: t("dayUnit"),
                  values: DAYS,
                  value: parts.days,
                  onChange: (days) => setDelay((now) => delayMinutes({ ...delayParts(now), days })),
                  spoken: (count) => t("daysSpoken", { count }),
                },
                {
                  id: "hours",
                  label: t("wheelHours"),
                  unit: t("hourUnit"),
                  values: HOURS,
                  value: parts.hours,
                  onChange: (hours) =>
                    setDelay((now) => delayMinutes({ ...delayParts(now), hours })),
                  spoken: (count) => t("hoursSpoken", { count }),
                },
                {
                  id: "minutes",
                  label: t("wheelMinutes"),
                  unit: t("minuteUnit"),
                  values: MINUTES,
                  value: parts.minutes,
                  onChange: (minutes) =>
                    setDelay((now) => delayMinutes({ ...delayParts(now), minutes })),
                  format: (value) => String(value).padStart(2, "0"),
                  spoken: (count) => t("minutesSpoken", { count }),
                },
              ]}
            />
            <div className="flex flex-wrap justify-center gap-2">
              {QUICK.map((minutes) => (
                <Button
                  key={minutes}
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-pressed={delay === minutes}
                  className="aria-pressed:border-primary"
                  onClick={() => setDelay(minutes)}
                >
                  {words(minutes)}
                </Button>
              ))}
            </div>
            <div className="flex flex-col gap-1 text-sm">
              {delay > 0 && at ? (
                <p>
                  {t(chosen.every((person) => person.approved) ? "goesOut" : "ifApprovedNow", {
                    when: format.dateTime(at, {
                      weekday: "short",
                      day: "numeric",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                      timeZone: artistTimeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
                    }),
                  })}
                  {one && first.timeZone
                    ? ` · ${t("theirs", { time: clock(first.timeZone) })}`
                    : null}
                </p>
              ) : (
                <p>{t("pickTime")}</p>
              )}
              {chosen.some((person) => person.approved && person.delayMinutes !== null) ? (
                <p className="text-muted-foreground">{t("withoutDelay")}</p>
              ) : null}
              {morningOn ? <p className="text-muted-foreground">{t("beforeMorning")}</p> : null}
              {hasByHand ? <p className="text-muted-foreground">{t("byHand")}</p> : null}
            </div>
            {result === "error" ? (
              <p role="alert" className="text-sm text-destructive">
                {t("error")}
              </p>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2">
              {chosen.some((person) => person.delayMinutes !== null) ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="me-auto"
                  disabled={pending}
                  onClick={() => save(null)}
                >
                  {t("remove")}
                </Button>
              ) : null}
              <Dialog.Close render={<Button type="button" variant="outline" />}>
                {t("cancel")}
              </Dialog.Close>
              <Button
                type="button"
                pending={pending}
                disabled={delay === 0 || chosen.length === 0}
                onClick={() => save(delay)}
              >
                {delay === 0 ? t("setNone") : t("set", { delay: words(delay) })}
              </Button>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
