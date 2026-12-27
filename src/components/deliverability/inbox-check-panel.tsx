"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";
import type {
  DeliverabilityFinding,
  DeliverabilityFix,
  DeliverabilityInput,
} from "@/server/domain/deliverability";
import { checkDeliverability } from "@/server/domain/deliverability";
import { TaggedText } from "@/components/message-editor/tagged-text";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type InboxCheckSettings = Pick<
  DeliverabilityInput,
  "sender" | "appUrl" | "listUnsubscribeHeader" | "optOutLine" | "campaignMessageCount"
>;

export function InboxCheckPanel({
  subject,
  body,
  template,
  settings,
  recipientName,
  onApplyFix,
  readOnly = false,
  folded = false,
}: {
  subject: string;
  body: string;
  template: { subject: string; body: string };
  settings: InboxCheckSettings;
  recipientName?: string;
  onApplyFix?: (fix: DeliverabilityFix) => void;
  readOnly?: boolean;
  /** Shows the result only, with the reasons behind a press. */
  folded?: boolean;
}) {
  const t = useTranslations("deliverability");
  const headingId = useId();
  const applyFix = onApplyFix ?? (() => {});
  const report = checkDeliverability({
    subject,
    body,
    template,
    ...settings,
    ...(recipientName ? { recipientName } : {}),
  });
  const level = ["looks_personal", "might_land_in_promotions", "risk_of_spam"].indexOf(
    report.level,
  );
  const levelClass = ["text-success neon-text", "text-signal neon-text", "text-destructive"][level];

  const details = (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <PreviewPart
          label={t("preview.subject")}
          text={subject}
          part="subject"
          findings={report.findings}
        />
        <PreviewPart label={t("preview.body")} text={body} part="body" findings={report.findings} />
      </div>

      <ul className="flex flex-col gap-2">
        {report.findings.map((finding, index) => (
          <Finding
            key={`${finding.id}-${finding.part}-${index}`}
            finding={finding}
            onApplyFix={applyFix}
            readOnly={readOnly}
          />
        ))}
      </ul>
    </>
  );
  if (folded) {
    return (
      <details className="border border-border">
        <summary className="cursor-pointer px-3 py-2 text-sm pointer-coarse:py-3 text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
          {t("title")}: <span className={levelClass}>{t(`levels.${report.level}`)}</span>
        </summary>
        <div className="flex flex-col gap-3 p-3">
          <p className="text-xs text-muted-foreground">{t("disclaimer")}</p>
          {details}
        </div>
      </details>
    );
  }

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 pixel-box border border-signal/60 bg-card p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h3 id={headingId} className="font-pixel text-lg text-signal">
            {t("title")}
          </h3>
          <p className="text-xs text-muted-foreground">{t("disclaimer")}</p>
        </div>
        <div className="min-w-40">
          <p className={cn("font-pixel text-sm", levelClass)}>{t(`levels.${report.level}`)}</p>
          <div
            role="meter"
            aria-label={t("meterLabel")}
            aria-valuemin={0}
            aria-valuemax={3}
            aria-valuenow={level + 1}
            aria-valuetext={t(`levels.${report.level}`)}
            className="mt-2 grid grid-cols-3 gap-1"
          >
            {[0, 1, 2].map((step) => (
              <span
                key={step}
                aria-hidden
                className={cn(
                  "h-2 border border-border",
                  step <= level &&
                    (level === 0
                      ? "border-success bg-success shadow-[0_0_8px_var(--success)]"
                      : level === 1
                        ? "border-signal bg-signal shadow-[0_0_8px_var(--signal)]"
                        : "border-destructive bg-destructive"),
                )}
              />
            ))}
          </div>
        </div>
      </div>

      {details}
    </section>
  );
}

function Finding({
  finding,
  onApplyFix,
  readOnly,
}: {
  finding: DeliverabilityFinding;
  onApplyFix: (fix: DeliverabilityFix) => void;
  readOnly: boolean;
}) {
  const t = useTranslations("deliverability");
  const canApply =
    finding.fix === "personal_subject" ||
    finding.fix === "add_greeting" ||
    finding.fix === "add_personal_note" ||
    finding.fix === "rewrite_personally" ||
    finding.fix === "reduce_exclamations";
  const settingsFix =
    finding.fix === "turn_off_header" || finding.fix === "soften_footer" ? "/settings/email" : null;

  return (
    <li className="flex flex-col gap-1 border-s-2 border-signal/50 ps-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-pixel text-xs uppercase text-muted-foreground">
          {t(`severity.${finding.severity}`)}
        </span>
        <span className="text-xs text-muted-foreground">{t(`parts.${finding.part}`)}</span>
        <strong className="text-sm">{t(`findings.${finding.id}.title`)}</strong>
      </div>
      <p className="text-sm text-muted-foreground">{t(`findings.${finding.id}.why`)}</p>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm">{t(`fixes.${finding.fix ?? "none"}`)}</p>
        {!readOnly && canApply && finding.fix ? (
          <Button type="button" size="sm" variant="outline" onClick={() => onApplyFix(finding.fix)}>
            {t(finding.fix === "personal_subject" ? "useThis" : "applyFix")}
          </Button>
        ) : !readOnly && settingsFix ? (
          <Link href={settingsFix} className={buttonVariants({ variant: "link", size: "sm" })}>
            {t("openSettings")}
          </Link>
        ) : null}
      </div>
    </li>
  );
}

function PreviewPart({
  label,
  text,
  part,
  findings,
}: {
  label: string;
  text: string;
  part: "subject" | "body";
  findings: readonly DeliverabilityFinding[];
}) {
  const relevant = findings.filter((finding) => finding.part === part);
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-sm bg-muted/40 p-2">
      <span className="font-pixel text-xs text-muted-foreground">{label}</span>
      <p className="break-words whitespace-pre-wrap text-sm leading-6">
        <TaggedText
          text={text}
          renderText={(words) => <HighlightedText text={words} findings={relevant} />}
        />
      </p>
    </div>
  );
}

function HighlightedText({
  text,
  findings,
}: {
  text: string;
  findings: readonly DeliverabilityFinding[];
}) {
  const patterns = findings.map((finding) => patternFor(finding.id)).filter(Boolean);
  if (patterns.length === 0) return text;
  const matcher = new RegExp(patterns.map((pattern) => `(?:${pattern?.source})`).join("|"), "giu");
  const pieces: ReactNode[] = [];
  let cursor = 0;
  for (const match of text.matchAll(matcher)) {
    const start = match.index;
    if (start > cursor) pieces.push(text.slice(cursor, start));
    pieces.push(
      <mark key={`${start}-${match[0]}`} className="bg-signal/25 text-foreground">
        {match[0]}
      </mark>,
    );
    cursor = start + match[0].length;
  }
  if (cursor === 0) return text;
  pieces.push(text.slice(cursor));
  return pieces;
}

function patternFor(id: DeliverabilityFinding["id"]): RegExp | null {
  switch (id) {
    case "promo_subject":
      return /\b(?:free|new release|exclusive|premiere|out now|buy)\b|!!!|\[promo\]|\p{Extended_Pictographic}/iu;
    case "long_subject":
    case "same_subject":
      return /.+/u;
    case "too_many_links":
    case "bare_long_url":
    case "shortened_url":
      return /https?:\/\/[^\s<>"')\]]+/iu;
    case "marketing_phrases":
      return /\b(?:click here|limited time|don't miss|do not miss)\b/iu;
    case "many_exclamations":
      return /!{3,}/u;
    default:
      return null;
  }
}
