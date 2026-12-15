"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import type { ConnectionCheck } from "@/server/channels/mail-failures";
import {
  sendTestEmailAction,
  testConnectionAction,
  type ConnectionTestState,
  type TestEmailState,
} from "./actions";

const idleCheck: ConnectionTestState = { status: "idle" };
const idleTestEmail: TestEmailState = { status: "idle" };

/** Both checks use the saved settings, never what is typed in the form. */
export function AccountChecks({ ownAddress, verified }: { ownAddress: string; verified: boolean }) {
  const t = useTranslations("emailAccount.checks");
  const [check, checkAction, checking] = useActionState(testConnectionAction, idleCheck);
  const [testEmail, testEmailAction, sending] = useActionState(sendTestEmailAction, idleTestEmail);

  return (
    <section aria-labelledby="checks-heading" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="checks-heading" className="text-lg font-medium">
          {t("heading")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t("description")} {verified ? t("verified") : t("notVerified")}
        </p>
      </div>

      <form action={checkAction} className="flex flex-col items-start gap-2">
        <Button type="submit" variant="outline" disabled={checking}>
          {checking ? t("testing") : t("test")}
        </Button>
        <div role="status" className="text-sm">
          {check.status === "done" ? (
            <ul className="flex flex-col gap-1">
              <CheckLine server="smtp" result={check.smtp} />
              {check.imap === null ? (
                <li className="text-muted-foreground">{t("imapOff")}</li>
              ) : (
                <CheckLine server="imap" result={check.imap} />
              )}
            </ul>
          ) : null}
          {check.status === "error" ? (
            <p className="text-destructive">{t(`problems.${check.error}`)}</p>
          ) : null}
        </div>
      </form>

      <form action={testEmailAction} className="flex flex-col items-start gap-2">
        <Button type="submit" variant="outline" disabled={sending}>
          {sending ? t("sending") : t("sendTestEmail")}
        </Button>
        <p className="text-xs text-muted-foreground">
          {t("testEmailHint", { address: ownAddress })}
        </p>
        <div role="status" className="text-sm">
          <TestEmailResult state={testEmail} address={ownAddress} />
        </div>
      </form>
    </section>
  );
}

function CheckLine({ server, result }: { server: "smtp" | "imap"; result: ConnectionCheck }) {
  const t = useTranslations("emailAccount");
  return (
    <li className={result === "ok" ? undefined : "text-destructive"}>
      <span className="font-medium">{t(`checks.server.${server}`)}:</span> {t(`results.${result}`)}
    </li>
  );
}

function TestEmailResult({ state, address }: { state: TestEmailState; address: string }) {
  const t = useTranslations("emailAccount");
  switch (state.status) {
    case "idle":
      return null;
    case "sent":
      return <p>{t("checks.testEmailSent", { address })}</p>;
    case "error":
      return <p className="text-destructive">{t(`checks.problems.${state.error}`)}</p>;
    case "failed":
      return (
        <p className="text-destructive">
          {state.mayHaveArrived
            ? t("checks.testEmailUnknown")
            : t("checks.testEmailFailed", { reason: t(`results.${state.code}`) })}
        </p>
      );
  }
}
