"use client";

import { useId, useOptimistic, useState, useTransition } from "react";
import { useTranslations } from "next-intl";

/**
 * "Deliver in each person's morning". Saves on change: it only moves when an
 * approved email goes out, so there is nothing to confirm.
 */
export function MorningSwitch({
  checked,
  action,
}: {
  checked: boolean;
  action: (deliverInMorning: boolean) => Promise<{ ok: boolean }>;
}) {
  const t = useTranslations("campaigns.review.morning");
  const id = useId();
  const [pending, startTransition] = useTransition();
  const [shown, setShown] = useOptimistic(checked);
  const [status, setStatus] = useState<"idle" | "saved" | "error">("idle");

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-start gap-2">
        <input
          type="checkbox"
          id={id}
          checked={shown}
          disabled={pending}
          aria-describedby={`${id}-hint`}
          onChange={(event) => {
            const next = event.target.checked;
            startTransition(async () => {
              setShown(next);
              const result = await action(next);
              setStatus(result.ok ? "saved" : "error");
            });
          }}
          className="mt-0.5 size-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-ring"
        />
        <label htmlFor={id} className="text-sm font-medium">
          {t("label")}
        </label>
      </div>
      <p id={`${id}-hint`} className="ps-6 text-xs text-muted-foreground">
        {t("hint")}
      </p>
      <p role="status" className="ps-6 text-xs">
        {status === "saved" && !pending ? (
          <span className="text-success">{t("saved")}</span>
        ) : status === "error" && !pending ? (
          <span className="text-destructive">{t("error")}</span>
        ) : null}
      </p>
    </div>
  );
}
