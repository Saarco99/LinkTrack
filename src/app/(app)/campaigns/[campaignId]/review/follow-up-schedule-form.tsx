"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { Button } from "@/components/ui/button";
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
  sentAt,
  scheduledAt,
  timeZone,
}: {
  action: (state: FollowUpScheduleState, formData: FormData) => Promise<FollowUpScheduleState>;
  sentAt: Date;
  scheduledAt: Date | null;
  timeZone: string;
}) {
  const t = useTranslations("campaigns.review.followUp");
  const [state, formAction, pending] = useActionState(action, initialState);
  const id = useId();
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

  return (
    <form
      action={formAction}
      aria-label={t("formLabel")}
      className="flex flex-col gap-2 pixel-box border border-signal/50 bg-signal/5 p-3"
    >
      <label htmlFor={id} className="font-pixel text-sm text-signal">
        {t("dateTime")}
      </label>
      <input
        id={id}
        name="followUpAt"
        type="datetime-local"
        step={60}
        min={minimum}
        max={maximum}
        defaultValue={value}
        required
        className="w-full border border-signal/60 bg-background px-3 py-2 font-pixel text-sm focus-visible:outline-2 focus-visible:outline-signal"
      />
      <p className="text-xs text-muted-foreground">
        {t("hint", { days: FOLLOW_UP_DELAY_DAYS, maxDays: FOLLOW_UP_MAX_AGE_DAYS })}{" "}
        {t("timeZone", { timeZone })}
      </p>
      {state.status === "saved" ? (
        <p role="status" className="text-sm text-success">
          {t("saved")}
        </p>
      ) : state.status === "error" ? (
        <p role="alert" className="text-sm text-destructive">
          {errors[state.reason]}
        </p>
      ) : null}
      <Button type="submit" size="sm" disabled={pending}>
        {t("save")}
      </Button>
    </form>
  );
}

export type { FollowUpScheduleError };
