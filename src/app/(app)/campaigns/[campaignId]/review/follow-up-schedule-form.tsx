"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { useDeviceTimeZone } from "@/components/device-time";
import { Button } from "@/components/ui/button";
import { useFirstError } from "@/components/use-first-error";
import {
  defaultFollowUpAt,
  FOLLOW_UP_DELAY_DAYS,
  FOLLOW_UP_MAX_AGE_DAYS,
  formatDateTimeLocal,
  latestFollowUpAt,
} from "@/server/domain/follow-ups";
import type { FollowUpScheduleError, FollowUpScheduleState } from "../../actions";

const initialState: FollowUpScheduleState = { status: "idle" };

export function FollowUpScheduleForm({
  action,
  name,
  sentAt,
  scheduledAt,
  timeZone: savedZone,
}: {
  action: (state: FollowUpScheduleState, formData: FormData) => Promise<FollowUpScheduleState>;
  /** Who the follow-up is for. */
  name: string;
  sentAt: Date;
  scheduledAt: Date | null;
  /** The clock LinkTrack keeps for the artist: used until the device's is known. */
  timeZone: string;
}) {
  const t = useTranslations("campaigns.review.followUp");
  const [state, formAction, pending, notReached] = useServerAction(action, initialState);
  const form = useFirstError(state);
  const id = useId();
  const timeZone = useDeviceTimeZone() ?? savedZone;
  const minimum = formatDateTimeLocal(defaultFollowUpAt(sentAt), timeZone) ?? "";
  const maximum = formatDateTimeLocal(latestFollowUpAt(sentAt), timeZone) ?? undefined;
  const value = formatDateTimeLocal(scheduledAt ?? defaultFollowUpAt(sentAt), timeZone) ?? minimum;
  const errors: Record<FollowUpScheduleError, string> = {
    not_found: t("errors.not_found"),
    not_eligible: t("errors.not_eligible"),
    not_contactable: t("errors.not_contactable"),
    invalid_date_time: t("errors.invalid_date_time"),
    invalid_time_zone: t("errors.invalid_time_zone"),
    too_soon: t("errors.too_soon"),
    too_late: t("errors.too_late", { days: FOLLOW_UP_MAX_AGE_DAYS }),
  };

  const wrongDate =
    state.status === "error" &&
    (state.reason === "invalid_date_time" ||
      state.reason === "too_soon" ||
      state.reason === "too_late");

  return (
    <form
      ref={form}
      action={formAction}
      aria-label={t("title", { name })}
      className="flex flex-col gap-2 pixel-box border border-signal/50 bg-signal/5 p-3"
    >
      <p aria-hidden className="font-pixel text-base">
        {t("title", { name })}
      </p>
      <label htmlFor={id} className="font-pixel text-sm text-signal">
        {t("dateTime")}
      </label>
      {/* The typed hour is read on the clock it was shown on. */}
      <input type="hidden" name="timeZone" value={timeZone} />
      <input
        key={timeZone}
        id={id}
        name="followUpAt"
        type="datetime-local"
        step={60}
        min={minimum}
        max={maximum}
        defaultValue={value}
        required
        aria-invalid={wrongDate ? true : undefined}
        aria-describedby={wrongDate ? `${id}-error` : undefined}
        className="w-full border border-signal/60 bg-background px-3 py-2 font-pixel text-sm focus-visible:outline-2 focus-visible:outline-signal"
      />
      <p className="text-xs text-muted-foreground">
        {t("hint", { days: FOLLOW_UP_DELAY_DAYS, maxDays: FOLLOW_UP_MAX_AGE_DAYS })}
      </p>
      {state.status === "saved" && !notReached ? (
        <p role="status" className="text-sm text-success">
          {t("saved")}
        </p>
      ) : state.status === "error" ? (
        <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
          {errors[state.reason]}
        </p>
      ) : null}
      <Button type="submit" size="sm" pending={pending}>
        {t("save")}
      </Button>
    </form>
  );
}

export type { FollowUpScheduleError };
