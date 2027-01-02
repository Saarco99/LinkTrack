"use client";

import { useTranslations } from "next-intl";
import { useEffect, type ReactNode } from "react";
import { ListenerNameFields } from "@/components/pool/listener-name-fields";
import { Button } from "@/components/ui/button";
import { useFirstError } from "@/components/use-first-error";
import { useServerAction } from "@/components/use-server-action";
import { loadPage } from "@/lib/full-page-load";
import type { JoinState } from "./actions";

/** With the invitation already bound, on the server. */
type JoinPageAction = (previous: JoinState, formData: FormData) => Promise<JoinState>;

/** Sends a form of this page, and opens where its answer leads as a new document (see `leaveTo`). */
function useJoinPage(action: JoinPageAction) {
  const [state, send, pending] = useServerAction<JoinState>(action, { status: "idle" });
  useEffect(() => {
    if (state.status === "leave") loadPage(state.to);
  }, [state]);
  return { state, send, pending: pending || state.status === "leave" };
}

/** Around the buttons of somebody who is not signed in. */
export function AccountForm({ action, children }: { action: JoinPageAction; children: ReactNode }) {
  const { send } = useJoinPage(action);
  return (
    <form action={send} className="flex flex-col gap-3">
      {children}
    </form>
  );
}

/** The button that joins. Somebody without a listener side says who they are first. */
export function JoinForm({
  action,
  name,
  suggested,
}: {
  action: JoinPageAction;
  /** Their listener name; null when they have none yet. */
  name: string | null;
  suggested: string;
}) {
  const t = useTranslations("join");
  const { state, send, pending } = useJoinPage(action);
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
      <p role="status" className="text-sm empty:-mt-5">
        {state.status === "refused" ? t("refused") : null}
      </p>
    </form>
  );
}
