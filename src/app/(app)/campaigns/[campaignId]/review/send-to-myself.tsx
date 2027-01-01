"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import type { FormAction } from "@/lib/form";
import { idleSelfTest, type SelfTestState } from "../../self-test-state";

/**
 * Sends the exact message to the artist's own inbox: no provider tells in
 * advance whether a message lands in the inbox, Promotions or spam, but the
 * artist's own mailbox shows it.
 */
export function SendToMyself({
  action,
  ownAddress,
}: {
  /** sendMessageToSelfAction bound to the message (see FormAction). */
  action: FormAction<SelfTestState>;
  ownAddress: string;
}) {
  const t = useTranslations("campaigns.review.selfTest");
  const [state, formAction, pending, notReached] = useServerAction(action, idleSelfTest);
  return (
    <form action={formAction} className="flex flex-col items-start gap-1 text-sm">
      <Button type="submit" variant="outline" size="sm" pending={pending}>
        {pending ? t("sending") : t("button")}
      </Button>
      <p className="text-xs text-muted-foreground">{t("hint", { address: ownAddress })}</p>
      <div role="status" aria-live="polite">
        {notReached ? null : <SelfTestResult state={state} address={ownAddress} />}
      </div>
    </form>
  );
}

function SelfTestResult({ state, address }: { state: SelfTestState; address: string }) {
  const t = useTranslations("campaigns.review.selfTest");
  const tAccount = useTranslations("emailAccount");
  switch (state.status) {
    case "idle":
      return null;
    case "sent":
      return <p>{t("sent", { address })}</p>;
    case "error":
      return <p className="text-destructive">{t(`errors.${state.error}`)}</p>;
    case "failed":
      return (
        <p className="text-destructive">
          {state.mayHaveArrived
            ? tAccount("checks.testEmailUnknown")
            : tAccount("checks.testEmailFailed", { reason: tAccount(`results.${state.code}`) })}
        </p>
      );
  }
}
