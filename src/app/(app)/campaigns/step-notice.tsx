"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { confirmSaved } from "@/lib/unsaved-work";
import { STEP_NOTICE_PARAMS, type StepNotice } from "@/server/domain/campaign-steps";

/**
 * What the step before saved. It takes the focus, so a screen reader says it
 * and the keyboard starts at the top of the new step. The address is cleaned
 * afterwards: reloading the page must not claim that something was saved again.
 */
export function StepNoticeBox({
  campaignId,
  notice,
  children,
}: {
  campaignId: string;
  notice: StepNotice;
  children?: ReactNode;
}) {
  const t = useTranslations("campaigns.notice");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus({ preventScroll: true });
    const url = new URL(window.location.href);
    // The message step was left before it could learn that its text is saved.
    // The address says so once: a page that comes back later confirms nothing.
    if (url.searchParams.get("saved") === "message") confirmSaved(campaignId);
    for (const name of STEP_NOTICE_PARAMS) url.searchParams.delete(name);
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }, [campaignId]);
  const text = () => {
    switch (notice.kind) {
      case "created":
        return t("created");
      case "added":
        return t("added", { added: notice.added, skipped: notice.skipped });
      case "message":
        return t("message", { updated: notice.updated, kept: notice.kept });
    }
  };
  return (
    <Alert ref={box} tabIndex={-1} role="status" className="outline-none">
      <AlertDescription className="flex flex-col gap-1">
        <span className="text-foreground">{text()}</span>
        {children}
      </AlertDescription>
    </Alert>
  );
}
