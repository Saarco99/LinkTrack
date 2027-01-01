"use client";

import { useTranslations } from "next-intl";
import { ListenerNameFields } from "@/components/pool/listener-name-fields";
import { Button } from "@/components/ui/button";
import { useFirstError } from "@/components/use-first-error";
import { useServerAction } from "@/components/use-server-action";
import type { JoinState } from "./actions";

/** The button that joins. Somebody without a listener side says who they are first. */
export function JoinForm({
  action,
  name,
  suggested,
}: {
  /** With the invitation already bound, on the server. */
  action: (previous: JoinState, formData: FormData) => Promise<JoinState>;
  /** Their listener name; null when they have none yet. */
  name: string | null;
  suggested: string;
}) {
  const t = useTranslations("join");
  const [state, send, pending] = useServerAction<JoinState>(action, { status: "idle" });
  const form = useFirstError(state);
  const failed = state.status === "error";
  return (
    <form ref={form} action={send} className="flex flex-col gap-5" noValidate>
      {name === null ? (
        <fieldset className="flex flex-col gap-5">
          <legend className="mb-4 font-pixel text-lg">{t("who")}</legend>
          <ListenerNameFields
            values={failed ? state.values : { publicName: suggested, role: "" }}
            fieldErrors={failed ? state.fieldErrors : {}}
          />
        </fieldset>
      ) : (
        <p className="text-sm">{t("as", { name })}</p>
      )}
      <Button type="submit" size="lg" pending={pending}>
        {t("submit")}
      </Button>
    </form>
  );
}
