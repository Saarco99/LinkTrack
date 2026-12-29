"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { TextareaField } from "@/components/form-field";
import { AnswerButton } from "@/components/listen/answer-button";
import { Button } from "@/components/ui/button";
import { COMMENT_MAX } from "@/server/domain/pool-reactions";
import type { Answered, CommentState, ContactState } from "./actions";
import { useDoing } from "./pool-visit";

/** A comment for the artist and "Let this artist contact me", closed until somebody wants it. */
export function WriteToArtist({
  entryId,
  writeAction,
  contactAction,
  title,
  initial,
}: {
  entryId: string;
  writeAction: (state: CommentState, formData: FormData) => Promise<Answered<CommentState>>;
  contactAction: (state: ContactState) => Promise<Answered<ContactState>>;
  title: string;
  initial: { comment: string | null; commentRemoved: boolean; contact: boolean };
}) {
  const t = useTranslations("pool.write");
  const id = useId();
  const [open, setOpen] = useState(false);
  const [words, write, writing] = useDoing("comment", entryId, writeAction, {
    comment: initial.comment,
    typed: null,
    answer: initial.commentRemoved ? "removed" : null,
  });
  const [contact, press] = useDoing("contact", entryId, contactAction, {
    on: initial.contact,
    gone: false,
  });
  const panel = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  // Only right after a press: a page Next.js kept hidden runs its effects again.
  const pressed = useRef(false);
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    if (open) panel.current?.querySelector<HTMLElement>("textarea, button")?.focus();
    else toggle.current?.focus();
  }, [open]);

  // Saving switches the button off for a moment, and the focus with it.
  const sent = useRef(false);
  const answer = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!sent.current || writing) return;
    sent.current = false;
    if (words.answer === "too_long") panel.current?.querySelector("textarea")?.focus();
    else answer.current?.focus();
  }, [words, writing]);

  const wrong = words.answer === "too_long" ? t("answers.too_long", { max: COMMENT_MAX }) : null;
  return (
    <div className="flex flex-col gap-3">
      {!open && (words.comment !== null || contact.on) ? (
        <p className="text-sm text-muted-foreground">
          {[words.comment === null ? null : t("wrote"), contact.on ? t("contactOn") : null]
            .filter(Boolean)
            .join(" ")}
        </p>
      ) : null}
      <Button
        ref={toggle}
        type="button"
        variant="outline"
        className="self-start"
        aria-expanded={open}
        aria-controls={`${id}-panel`}
        aria-label={t(open ? "closeLabel" : "openLabel", { track: title })}
        onClick={() => {
          pressed.current = true;
          setOpen(!open);
        }}
      >
        {t(open ? "close" : "open")}
      </Button>
      <div
        ref={panel}
        id={`${id}-panel`}
        hidden={!open}
        className={open ? "flex max-w-xl flex-col gap-6 border-t pt-4" : undefined}
      >
        {words.answer === "removed" ? (
          <p ref={answer} tabIndex={-1} className="text-sm outline-none">
            {t("answers.removed")}
          </p>
        ) : (
          <form
            action={write}
            onSubmit={() => {
              sent.current = true;
            }}
            className="flex flex-col gap-3"
            noValidate
          >
            <TextareaField
              // A comment that was deleted in the settings leaves the field too.
              key={initial.comment}
              id={`${id}-comment`}
              name="comment"
              dir="auto"
              label={t("comment")}
              hint={t("commentHint")}
              defaultValue={words.typed ?? words.comment ?? ""}
              maxLength={COMMENT_MAX}
              rows={3}
              error={wrong ?? undefined}
            />
            <Button type="submit" pending={writing} className="self-start">
              {t("save")}
            </Button>
            <p
              ref={answer}
              role="status"
              tabIndex={-1}
              className="text-sm outline-none empty:-mt-2"
            >
              {words.answer === null || wrong ? null : t(`answers.${words.answer}`)}
            </p>
          </form>
        )}
        <form action={press} className="flex flex-col items-start gap-2">
          <AnswerButton
            name="contact"
            value={contact.on ? "off" : "on"}
            label={t("contact")}
            chosen={contact.on}
            good
            compact
            disabled={false}
            describedBy={`${id}-contact`}
          />
          <p id={`${id}-contact`} className="text-xs text-muted-foreground">
            {t(contact.on ? "contactOnHint" : "contactHint")}
          </p>
          <p role="status" className="text-sm empty:-mt-2">
            {contact.gone ? t("answers.gone") : null}
          </p>
        </form>
      </div>
    </div>
  );
}
