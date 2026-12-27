import { useTranslations } from "next-intl";
import { questionToShow } from "@/server/domain/listening/feedback";

/**
 * What a person wrote in the feedback form, for the artist only: a shared
 * report never shows the preferred version. The question is there when the
 * page asked something else than usual.
 */
export function FeedbackWords({
  comment,
  commentQuestion,
  preferredVersion,
}: {
  comment: string | null;
  commentQuestion: string | null;
  preferredVersion: string | null;
}) {
  const t = useTranslations("feedbackWords");
  const tForm = useTranslations("listen.feedback");
  const question = questionToShow(commentQuestion, tForm("comment"));
  return (
    <>
      {comment ? (
        <div className="mt-1 text-sm wrap-anywhere">
          {question ? <p className="font-medium">{question}</p> : null}
          <blockquote className="whitespace-pre-line text-muted-foreground">“{comment}”</blockquote>
        </div>
      ) : null}
      {preferredVersion ? (
        <p className="text-sm wrap-anywhere text-muted-foreground">
          {t("preferredVersion", { version: preferredVersion })}
        </p>
      ) : null}
    </>
  );
}
