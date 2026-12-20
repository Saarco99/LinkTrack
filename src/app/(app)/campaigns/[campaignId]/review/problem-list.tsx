"use client";

import { useTranslations } from "next-intl";
import { Alert, AlertDescription } from "@/components/ui/alert";
import type { RenderProblem } from "@/server/repositories/campaigns";
import { useTemplateText } from "../../use-template-text";

/** Why a draft has no text, and what the artist can do about it. */
export function ProblemList({ problem }: { problem: RenderProblem }) {
  const t = useTranslations("campaigns.review");
  const text = useTemplateText();
  return (
    <Alert variant="destructive">
      <AlertDescription className="flex flex-col gap-1">
        <ul className="list-disc ps-5">
          {text.problem(problem).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <span>{t("problemHint")}</span>
      </AlertDescription>
    </Alert>
  );
}

/** The same reasons as plain lines, for a message's closed row. */
export function ProblemLines({ problem }: { problem: RenderProblem }) {
  const text = useTemplateText();
  return text.problem(problem).map((line) => <span key={line}>{line}</span>);
}
