"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { FormError } from "@/components/form-error";
import { TextareaField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useHydrated } from "@/components/use-hydrated";
import { idleFormState, type FormAction } from "@/lib/form";
import { LEGAL_BODY_MAX } from "@/server/domain/legal-pages";
import type { LegalFormState } from "../actions";

const KNOWN_ERRORS = ["empty", "too_long", "unfinished"] as const;
type KnownError = (typeof KNOWN_ERRORS)[number];

function isKnown(code: string): code is KnownError {
  return (KNOWN_ERRORS as readonly string[]).includes(code);
}

export function LegalForm({
  action,
  body,
}: {
  /** saveLegalPageAction bound to the page's slug (see FormAction). */
  action: FormAction<LegalFormState>;
  body: string;
}) {
  const t = useTranslations("admin.legal");
  const [state, formAction, pending] = useActionState<LegalFormState, FormData>(
    action,
    idleFormState,
  );
  const failed = state.status === "error" ? state : null;
  const code = failed?.fieldErrors.body ?? failed?.formError ?? null;
  const message = code ? t(isKnown(code) ? `errors.${code}` : "errors.unknown") : null;
  // Until React takes over, it would put the starting text back over anything
  // typed. A press before then sends the form without JavaScript, which works.
  const ready = useHydrated();

  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate>
      <TextareaField
        id="body"
        label={t("text")}
        hint={t("textHint")}
        defaultValue={failed?.values.body ?? body}
        maxLength={LEGAL_BODY_MAX}
        readOnly={!ready}
        rows={20}
        className="max-h-[65vh] overflow-y-auto"
      />
      <FormError message={message} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" name="intent" value="draft" variant="outline" disabled={pending}>
          {t("saveDraft")}
        </Button>
        <Button type="submit" name="intent" value="publish" disabled={pending}>
          {t("publish")}
        </Button>
        <p role="status" className="text-sm text-muted-foreground">
          {state.status === "saved" ? t("draftSaved") : null}
          {state.status === "published" ? t("publishedNow") : null}
        </p>
      </div>
      <p className="max-w-prose text-xs text-muted-foreground">{t("publishHint")}</p>
    </form>
  );
}
