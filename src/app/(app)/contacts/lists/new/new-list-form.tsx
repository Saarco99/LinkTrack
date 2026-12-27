"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useFirstError } from "@/components/use-first-error";
import { idleFormState } from "@/lib/form";
import { createListAction } from "../actions";
import { PeoplePicker, type Person } from "../people-picker";
import { useListErrorText } from "../use-list-error-text";

export function NewListForm({ people }: { people: Person[] }) {
  const t = useTranslations("contacts.lists");
  const errorText = useListErrorText();
  const [state, formAction, pending] = useActionState(createListAction, idleFormState);
  const form = useFirstError(state);
  const failed = state.status === "error" ? state : null;
  const pickError = errorText(failed?.fieldErrors.contactId);

  return (
    <form ref={form} action={formAction} className="flex flex-col gap-6" noValidate>
      <FormField
        id="name"
        label={t("name")}
        hint={t("nameHint")}
        defaultValue={failed?.values.name ?? ""}
        className="max-w-sm"
        error={errorText(failed?.fieldErrors.name)}
      />
      {people.length === 0 ? (
        <p className="text-muted-foreground">{t("noContacts")}</p>
      ) : (
        <PeoplePicker people={people} label={t("pickPeople")} />
      )}
      {pickError ? (
        <p role="alert" className="text-sm text-destructive">
          {pickError}
        </p>
      ) : null}
      <Button type="submit" pending={pending} disabled={people.length === 0} className="self-start">
        {t("create")}
      </Button>
    </form>
  );
}
