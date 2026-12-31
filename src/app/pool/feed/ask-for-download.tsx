"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { FormError } from "@/components/form-error";
import { TextareaField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { sendByHand } from "@/lib/form";
import { CHATS_A_DAY, IN_A_ROW, MESSAGE_MAX } from "@/server/domain/pool-chat";
import type { FeedTrack } from "@/server/services/pool-feed";
import { askForDownloadAction, type AskAnswer } from "../actions";

type Problem = Exclude<AskAnswer, "asked" | "open">;

/** Behind "More": a question to the artist for a download, or that it was asked. */
export function AskForDownload({
  track,
  listenerName,
  onAnswer,
}: {
  track: FeedTrack;
  listenerName: string;
  /**
   * Asked, or no question needed: the artist opened it for everybody meanwhile.
   * And whether the question still stood on the screen when the answer came.
   */
  onAnswer: (state: "asked" | "open", waited: boolean) => void;
}) {
  const t = useTranslations("pool.feed.download");
  const tChat = useTranslations("pool.chat");
  const id = useId();
  const [problem, setProblem] = useState<Problem | null>(null);
  const [sending, startSending] = useTransition();
  const field = useRef<HTMLDivElement>(null);
  const says = useRef<HTMLParagraphElement>(null);
  const isAsked = track.download?.state === "asked";
  // At first the field, and once it is asked the form is gone, and the focus with it.
  useEffect(() => {
    if (isAsked) says.current?.focus();
    else field.current?.querySelector("textarea")?.focus();
  }, [isAsked]);

  const send = () =>
    startSending(async () => {
      const words = field.current?.querySelector("textarea")?.value ?? "";
      const answer = await askForDownloadAction(track.entryId, words).catch(
        () => "failed" as const,
      );
      const isDone = answer === "asked" || answer === "open";
      setProblem(isDone ? null : answer);
      if (isDone) onAnswer(answer, field.current !== null);
    });
  const name = track.artist ?? tChat("someArtist");
  const why = (code: Problem) =>
    code === "gone" || code === "failed"
      ? t(code)
      : code === "too_fast" || code === "too_long"
        ? tChat(`errors.${code}`, { max: MESSAGE_MAX })
        : tChat(`problems.${code}`, { name, count: IN_A_ROW, most: CHATS_A_DAY });

  return (
    <>
      <p ref={says} role="status" tabIndex={-1} className="outline-none empty:hidden">
        {isAsked ? t("asked") : null}
      </p>
      {isAsked ? null : (
        <form
          action={send}
          onSubmit={(event) => sendByHand(event, send)}
          className="flex flex-col gap-4"
        >
          <p className="text-sm">{t("askWhat", { name: listenerName })}</p>
          <div ref={field}>
            <TextareaField
              id={`${id}-words`}
              label={t("words")}
              hint={t("wordsHint")}
              maxLength={MESSAGE_MAX}
              rows={2}
              dir="auto"
            />
          </div>
          <FormError message={problem && why(problem)} />
          <Button type="submit" pending={sending} className="self-start">
            {t("send")}
          </Button>
        </form>
      )}
    </>
  );
}
