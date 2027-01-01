"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { FormField, SelectField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { useFirstError } from "@/components/use-first-error";
import { GENRES } from "@/server/domain/genres";
import { LISTENER_ROLES, listenerLimits } from "@/server/domain/listener-profile";
import { saveListenerAction, type ListenerFormState } from "./actions";

export interface ListenerFormValues {
  publicName: string;
  role: string;
  genres: readonly string[];
}

/** Who somebody is in the pool: asked on the first visit, changed in the settings. */
export function ListenerForm({ initial, submit }: { initial: ListenerFormValues; submit: string }) {
  const t = useTranslations("pool.profile");
  const tRoles = useTranslations("pool.roles");
  const tGenres = useTranslations("genres");
  const tForms = useTranslations("forms");
  const errorText = useErrorText();
  const [state, action, pending, notReached] = useServerAction<ListenerFormState>(
    saveListenerAction,
    {
      status: "idle",
    },
  );
  const form = useFirstError(state);
  const values = state.status === "error" ? state.values : initial;
  const error = (name: "publicName" | "role") =>
    state.status === "error" ? errorText(state.fieldErrors[name]) : undefined;

  return (
    <form ref={form} action={action} className="flex max-w-xl flex-col gap-6" noValidate>
      <FormField
        id="publicName"
        label={t("publicName")}
        hint={t("publicNameHint")}
        defaultValue={values.publicName}
        maxLength={listenerLimits.publicName}
        autoComplete="nickname"
        required
        error={error("publicName")}
      />
      <SelectField
        // React's reset after an action puts a select back to its first option.
        key={`role-${values.role}`}
        id="role"
        label={t("role")}
        defaultValue={values.role}
        required
        options={[
          { value: "", label: t("pickRole") },
          ...LISTENER_ROLES.map((role) => ({ value: role, label: tRoles(role) })),
        ]}
        error={error("role")}
      />
      <fieldset aria-describedby="genres-hint">
        <legend className="text-sm font-medium">{t("genres")}</legend>
        <p id="genres-hint" className="mt-1 mb-2 text-xs text-muted-foreground">
          {t("genresHint")}
        </p>
        <div className="grid grid-cols-2 gap-x-4 sm:grid-cols-3">
          {GENRES.map((genre) => (
            <label key={genre} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="genres"
                value={genre}
                defaultChecked={values.genres.includes(genre)}
                className="size-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-ring"
              />
              {tGenres(genre)}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex items-center gap-4">
        <Button type="submit" size="lg" pending={pending}>
          {submit}
        </Button>
        <p role="status" className="text-sm text-success">
          {state.status === "saved" && !notReached ? tForms("saved") : null}
        </p>
      </div>
    </form>
  );
}
