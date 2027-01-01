"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { FormAction } from "@/lib/form";
import type { RemoveAudioState } from "../actions";
import { EmptyPageQuestion, useFocusBack } from "../empty-page-question";

/** Removes a link; the last thing people would hear is asked about first while messages wait. */
export function RemoveLink({
  action,
  link,
  trackTitle,
}: {
  action: FormAction<RemoveAudioState>;
  link: string;
  trackTitle: string;
}) {
  const t = useTranslations("tracks.assets");
  const tAsk = useTranslations("tracks.audio.ask");
  const formId = useId();
  const [state, formAction, pending] = useServerAction(action, { status: "idle" });
  const [declined, setDeclined] = useState<RemoveAudioState | null>(null);
  const asked = state.status === "confirm" && state !== declined ? state : null;
  const button = useRef<HTMLButtonElement>(null);
  const giveFocusBack = useFocusBack(button);
  return (
    <>
      <form id={formId} action={formAction}>
        <Button
          ref={button}
          type="submit"
          variant="ghost"
          size="sm"
          disabled={pending || asked !== null}
          aria-label={t("removeLabel", { link })}
        >
          {t("remove")}
        </Button>
      </form>
      {asked ? (
        <EmptyPageQuestion
          key={asked.people}
          question={tAsk("question", { track: trackTitle })}
          buttons={
            <>
              <Button
                type="submit"
                form={formId}
                name="agreedPeople"
                value={asked.people}
                pending={pending}
              >
                {tAsk("yes")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => {
                  setDeclined(asked);
                  giveFocusBack();
                }}
              >
                {tAsk("no")}
              </Button>
            </>
          }
        >
          <p className="text-signal">{tAsk("people", { people: asked.people })}</p>
          <p>{tAsk("then")}</p>
          <p>{tAsk("otherLink")}</p>
        </EmptyPageQuestion>
      ) : null}
    </>
  );
}
