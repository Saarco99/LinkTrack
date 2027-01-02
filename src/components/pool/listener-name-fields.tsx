import { useTranslations } from "next-intl";
import { FormField, SelectField } from "@/components/form-field";
import { useErrorText } from "@/components/use-error-text";
import type { FieldErrors } from "@/lib/form";
import { LISTENER_ROLES, listenerLimits } from "@/server/domain/listener-profile";

/** The name of a listener and what they do with music: on the first visit, and when they join a private pool. */
export function ListenerNameFields({
  values,
  fieldErrors,
}: {
  values: { publicName: string; role: string };
  fieldErrors: FieldErrors;
}) {
  const t = useTranslations("pool.profile");
  const tRoles = useTranslations("pool.roles");
  const errorText = useErrorText();
  return (
    <>
      <FormField
        id="publicName"
        label={t("publicName")}
        hint={t("publicNameHint")}
        defaultValue={values.publicName}
        maxLength={listenerLimits.publicName}
        autoComplete="nickname"
        required
        error={errorText(fieldErrors.publicName)}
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
        error={errorText(fieldErrors.role)}
      />
    </>
  );
}
