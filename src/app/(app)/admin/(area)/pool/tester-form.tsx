"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";
import { FieldShell, describedBy } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useFirstError } from "@/components/use-first-error";
import { useServerAction } from "@/components/use-server-action";
import { idleFormState, type FormAction } from "@/lib/form";

export function TesterForm({ action }: { action: FormAction }) {
  const t = useTranslations("admin.pool.testers");
  const id = `${useId()}-email`;
  const [state, send, pending] = useServerAction(action, idleFormState);
  const form = useFirstError(state);
  const failed = state.status === "error" ? state : null;
  const code = failed?.fieldErrors.email;
  const messages = {
    id,
    label: t("email"),
    error: code ? t(code === "already" ? "already" : "invalid") : undefined,
  };
  return (
    <form ref={form} action={send} className="flex max-w-xl flex-col gap-4" noValidate>
      <FieldShell {...messages}>
        <Input
          id={id}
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
      <Button type="submit" pending={pending} className="self-start">
        {t("add")}
      </Button>
    </form>
  );
}
