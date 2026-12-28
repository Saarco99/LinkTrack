"use client";

import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { checkAssistedAction } from "./actions";
import { isTooSoon, type QueueItemError } from "./queue-state";

/**
 * "Did you send it?", over the list when the artist comes back from a chat.
 * When the message changed meanwhile, for example in another window, it says
 * that instead. Escape counts as "Not yet", and so does Back in browsers that
 * close a dialog with it. Leaving the page answers nothing.
 */
export function SentQuestion({
  messageId,
  name,
  problem,
  unexpected,
  saving,
  onChecked,
  onSent,
  onNotYet,
  onKnown,
}: {
  messageId: string;
  /** Null while it is not known: a message that is not on this list. */
  name: string | null;
  /** Why there is nothing to answer any more. */
  problem: QueueItemError | null;
  /** The last thing asked of the server about it failed. */
  unexpected: boolean;
  saving: boolean;
  /** The server knows better than this page: the message cannot be marked as sent now. */
  onChecked: (error: QueueItemError, name: string) => void;
  onSent: () => void;
  onNotYet: () => void;
  /** The artist read why there is nothing to answer. */
  onKnown: () => void;
}) {
  const t = useTranslations("queue");
  const dialog = useRef<HTMLDialogElement>(null);
  const answers = useRef<HTMLDivElement>(null);
  const leaving = useRef(false);
  const shownAt = useRef(0);
  const id = useId();
  const shown = name !== null;
  const [answered, setAnswered] = useState(false);
  /** Saying that it was sent did not work, and can be tried again. */
  const failed = answered && unexpected;

  const checked = useEffectEvent(onChecked);
  useEffect(() => {
    let here = true;
    void checkAssistedAction(messageId)
      .then((result) => {
        if (here && !result.ok) checked(result.error, result.name);
      })
      // "Yes" asks the server again, and says it when that fails too.
      .catch(() => undefined);
    return () => {
      here = false;
    };
  }, [messageId]);

  useEffect(() => {
    const element = dialog.current;
    if (!shown || !element) return;
    leaving.current = false;
    if (!element.open) element.showModal();
    shownAt.current = Date.now();
    // Next.js keeps a page that was left, and it must not come back covered.
    return () => {
      leaving.current = true;
      element.close();
    };
  }, [shown]);

  useEffect(() => {
    // A button that was off, or that went away, dropped the focus.
    if (shown && !saving) answers.current?.querySelector("button")?.focus();
  }, [shown, saving, problem]);

  if (!shown) return null;
  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-title`}
      aria-describedby={problem || failed ? `${id}-text` : undefined}
      onClose={() => {
        // Closed by the page itself. The event comes later, when React may
        // have shown it again already, as it does in development.
        if (leaving.current || dialog.current?.open) return;
        if (problem) onKnown();
        else onNotYet();
      }}
      className="mx-auto mt-auto mb-0 w-full max-w-lg border-t border-border bg-background p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-foreground backdrop:bg-black/60 sm:mb-auto sm:border"
    >
      <h2 id={`${id}-title`} className="font-pixel text-xl wrap-anywhere">
        {problem ? t("back.changedTitle", { name }) : t("back.question", { name })}
      </h2>
      {problem || failed ? (
        <p id={`${id}-text`} role="alert" className="mt-2">
          {problem === "not_waiting" ? t("back.changed") : t(`errors.${problem ?? "unexpected"}`)}
        </p>
      ) : null}
      <div ref={answers} className="mt-5 flex flex-col gap-3">
        {problem ? (
          <Button type="button" size="lg" className="h-13 w-full" onClick={onKnown}>
            {t("back.known")}
          </Button>
        ) : (
          <>
            <Button
              type="button"
              size="lg"
              className="h-13 w-full"
              onKeyDown={(event) => {
                // Holding Enter down is no answer.
                if (event.repeat) event.preventDefault();
              }}
              onClick={() => {
                // It may have come up under a tap that was meant for the page.
                if (isTooSoon(Date.now(), shownAt.current)) return;
                setAnswered(true);
                onSent();
              }}
              pending={saving}
            >
              {saving ? t("saving") : t("back.yes")}
            </Button>
            <Button
              type="button"
              size="lg"
              variant="outline"
              className="h-13 w-full"
              onClick={onNotYet}
              disabled={saving}
            >
              {t("back.notYet")}
            </Button>
          </>
        )}
      </div>
    </dialog>
  );
}
