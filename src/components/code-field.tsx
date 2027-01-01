"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ClipboardEvent } from "react";
import { describedBy, FieldShell } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useHydrated } from "@/components/use-hydrated";
import { codeIn, codeTyped } from "@/lib/one-time-code";

/** Why "Paste code" brought nothing. A new object each time, so each press speaks. */
type Problem = { text: "noCode" | "notAllowed" };

/**
 * The field for the six digits of an authenticator app, and a button that
 * pastes them. What was copied stays in this browser: only a code goes into
 * the field, and nothing else is kept or shown.
 */
export function CodeField({
  id,
  label,
  autoFocus,
  sendsItself = false,
  pending,
}: {
  id: string;
  label: string;
  autoFocus?: boolean;
  /** Send the form as soon as the six digits are there, once for each code. */
  sendsItself?: boolean;
  pending: boolean;
}) {
  const t = useTranslations("auth.code");
  const hydrated = useHydrated();
  // Missing without https and in old browsers.
  const canPaste = hydrated && Boolean(navigator.clipboard?.readText);
  const input = useRef<HTMLInputElement>(null);
  const sent = useRef<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);

  // After the message is in the page, so a screen reader reads it with the field.
  useEffect(() => {
    if (problem) input.current?.focus();
  }, [problem]);

  function arrived(code: string | null) {
    if (!sendsItself || code === null || code === sent.current) return;
    sent.current = code;
    input.current?.form?.requestSubmit();
  }

  function put(code: string) {
    if (!input.current) return;
    input.current.value = code;
    arrived(code);
  }

  async function paste() {
    setProblem(null);
    let copied: string;
    try {
      // First thing in the press: Safari refuses it at any other moment.
      copied = await navigator.clipboard.readText();
    } catch {
      setProblem({ text: "notAllowed" });
      return;
    }
    const code = codeIn(copied);
    if (code) put(code);
    else setProblem({ text: "noCode" });
  }

  function pastedIntoField(event: ClipboardEvent<HTMLInputElement>) {
    setProblem(null);
    const code = codeIn(event.clipboardData.getData("text"));
    // Anything else goes in as it is, such as half of a code.
    if (!code) return;
    event.preventDefault();
    put(code);
  }

  const error = problem ? t(problem.text) : undefined;
  return (
    <FieldShell id={id} label={label} error={error}>
      <div className="flex gap-2">
        <Input
          ref={input}
          id={id}
          name={id}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[\s\-]*([0-9][\s\-]*){6}"
          title={t("sixDigits")}
          aria-describedby={describedBy({ id, label, error })}
          required
          autoFocus={autoFocus}
          onPaste={pastedIntoField}
          onChange={(event) => {
            setProblem(null);
            arrived(codeTyped(event.target.value));
          }}
        />
        {/* Keeps its place until the browser says what it can, so the field does not move. */}
        {!hydrated || canPaste ? (
          <Button
            type="button"
            variant="outline"
            className={hydrated ? undefined : "invisible"}
            disabled={pending}
            onClick={paste}
          >
            {t("paste")}
          </Button>
        ) : null}
      </div>
    </FieldShell>
  );
}
