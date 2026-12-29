"use client";

import { useTranslations } from "next-intl";
import { useActionState, useEffect, useId, useRef, useState } from "react";
import { TextareaField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { COMMENT_MAX } from "@/server/domain/pool-reactions";
import type { CommentState, ContactState } from "./actions";

/** A comment for the artist and "Let this artist contact me", closed until somebody wants it. */
export function WriteToArtist({
  writeAction,
  contactAction,
  title,
  initial,
}: {
  writeAction: (state: CommentState, formData: FormData) => Promise<CommentState>;
  contactAction: (state: ContactState) => Promise<ContactState>;
  title: string;
  initial: { comment: string | null; commentRemoved: boolean; contact: boolean };
}) {
  const t = useTranslations("pool.write");
  const id = useId();
  const [open, setOpen] = useState(false);
  const [words, write, writing] = useActionState(writeAction, {
    comment: initial.comment,
    typed: null,
    answer: initial.commentRemoved ? "removed" : null,
  });
  const [contact, press, pressing] = useActionState(contactAction, {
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
          <p className="text-sm">{t("answers.removed")}</p>
        ) : (
          <form action={write} className="flex flex-col gap-3" noValidate>
            <TextareaField
              id={`${id}-comment`}
              name="comment"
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
            <p role="status" className="text-sm empty:hidden">
              {words.answer === null || wrong ? null : t(`answers.${words.answer}`)}
            </p>
          </form>
        )}
        <form action={press} className="flex flex-col items-start gap-2">
          <Button
            type="submit"
            variant="outline"
            aria-pressed={contact.on}
            aria-describedby={`${id}-contact`}
            pending={pressing}
            className={contact.on ? "border-success bg-success/15 text-success" : undefined}
          >
            {t("contact")}
          </Button>
          <p id={`${id}-contact`} className="text-xs text-muted-foreground">
            {t(contact.on ? "contactOnHint" : "contactHint")}
          </p>
          <p role="status" className="text-sm empty:hidden">
            {contact.gone ? t("answers.gone") : null}
          </p>
        </form>
      </div>
    </div>
  );
}
