import { useTranslations } from "next-intl";
import type { WillPlay } from "@/server/domain/listening/feedback";
import type { AnswerCount, OwnAnswer } from "@/server/domain/page-questions";

/** The words of an answer: three have words of their own, the rest is what somebody wrote. */
export function useAnswerText(): (answer: Pick<OwnAnswer, "kind" | "answer">) => string {
  const t = useTranslations("ownAnswers.answers");
  return ({ kind, answer }) => (kind === "yes_maybe_no" ? t(answer as WillPlay) : answer);
}

/** One person's answers, each under the question as they read it. For the artist only. */
export function OwnAnswers({ answers }: { answers: readonly OwnAnswer[] }) {
  const textOf = useAnswerText();
  if (answers.length === 0) return null;
  return (
    <dl className="mt-1 flex flex-col gap-1 text-sm wrap-anywhere">
      {answers.map((own) => (
        <div key={`${own.kind} ${own.question}`}>
          <dt className="font-medium">{own.question}</dt>
          <dd className="whitespace-pre-line text-muted-foreground">
            {own.kind === "short_text" ? `“${own.answer}”` : textOf(own)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** How often each answer was given. Every question stands alone. */
export function AnswerCounts({ counts }: { counts: readonly AnswerCount[] }) {
  const t = useTranslations("ownAnswers");
  const textOf = useAnswerText();
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {counts.map(({ kind, question, total, answers }) => (
        <li
          key={`${kind} ${question}`}
          className="pixel-box flex min-w-0 flex-col gap-2 border p-3 text-sm"
        >
          <p className="font-medium wrap-anywhere">{question}</p>
          <dl className="flex flex-col gap-1">
            {answers.map(({ answer, count }) => (
              <div key={answer} className="flex items-baseline justify-between gap-3">
                <dt className="min-w-0 wrap-anywhere">{textOf({ kind, answer })}</dt>
                <dd className="font-pixel">{count}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted-foreground">{t("total", { count: total })}</p>
        </li>
      ))}
    </ul>
  );
}
