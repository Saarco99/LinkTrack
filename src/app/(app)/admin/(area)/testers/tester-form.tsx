"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";
import { FieldShell, describedBy } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useFirstError } from "@/components/use-first-error";
import { useServerAction } from "@/components/use-server-action";
import { idleFormState, type FormAction } from "@/lib/form";
import type { TestedFeature } from "@/server/domain/testing";

/** Everything that is being tried is ticked at first. */
export function TesterForm({
  action,
  features,
}: {
  action: FormAction;
  features: readonly TestedFeature[];
}) {
  const t = useTranslations("admin.testers");
  const id = useId();
  const [state, send, pending] = useServerAction(action, idleFormState);
  const form = useFirstError(state);
  const failed = state.status === "error" ? state : null;
  const code = failed?.fieldErrors.email;
  const messages = {
    id: `${id}-email`,
    label: t("email"),
    error: code ? t(code === "already" ? "already" : "invalid") : undefined,
  };
  const noneTicked = failed?.fieldErrors.features !== undefined;
  const ticked = failed?.values.features?.split(" ") ?? features;
  return (
    <form ref={form} action={send} className="flex max-w-xl flex-col gap-4" noValidate>
      <FieldShell {...messages}>
        <Input
          id={messages.id}
          name="email"
          type="email"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          defaultValue={failed?.values.email ?? ""}
          aria-describedby={describedBy(messages)}
          aria-invalid={messages.error ? true : undefined}
        />
      </FieldShell>
      <fieldset
        className="flex min-w-0 flex-col gap-1"
        aria-describedby={noneTicked ? `${id}-none` : undefined}
      >
        <legend className="mb-1 text-sm font-medium">{t("tries")}</legend>
        {features.map((feature) => (
          <label
            key={feature}
            className="flex min-h-9 items-center gap-2 text-sm pointer-coarse:min-h-11"
          >
            <input
              type="checkbox"
              name="features"
              value={feature}
              defaultChecked={ticked.includes(feature)}
              aria-invalid={noneTicked || undefined}
              className="size-4 accent-primary"
            />
            {t(`features.${feature}`)}
          </label>
        ))}
        {noneTicked ? (
          <p id={`${id}-none`} className="text-xs text-destructive">
            {t("none")}
          </p>
        ) : null}
      </fieldset>
      <Button type="submit" pending={pending} className="self-start">
        {t("add")}
      </Button>
    </form>
  );
}
