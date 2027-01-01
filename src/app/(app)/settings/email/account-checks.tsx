"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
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

/**
 * Both checks use the saved settings, never what is typed in the form. A
 * connected Gmail shows only the test email, which is its real check.
 */
export function AccountChecks({
  ownAddress,
  connectionTest = true,
}: {
  ownAddress: string;
  connectionTest?: boolean;
}) {
  const t = useTranslations("emailAccount.checks");
  const [check, checkAction, checking, checkNotReached] = useServerAction(
    testConnectionAction,
    idleCheck,
  );
  const [testEmail, testEmailAction, sending, sendNotReached] = useServerAction(
    sendTestEmailAction,
    idleTestEmail,
  );

  return (
    <div className="flex flex-col gap-4">
      {connectionTest ? (
        <form action={checkAction} className="flex flex-col items-start gap-2">
          <Button type="submit" variant="outline" pending={checking}>
            {checking ? t("testing") : t("test")}
          </Button>
          <div role="status" className="text-sm">
            {check.status === "done" && !checkNotReached ? (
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
      ) : null}

      <form action={testEmailAction} className="flex flex-col items-start gap-2">
        <Button type="submit" variant="outline" pending={sending}>
          {sending ? t("sending") : t("sendTestEmail")}
        </Button>
        <p className="text-xs text-muted-foreground">
          {t("testEmailHint", { address: ownAddress })}
        </p>
        <div role="status" className="text-sm">
          {sendNotReached ? null : <TestEmailResult state={testEmail} address={ownAddress} />}
        </div>
      </form>
    </div>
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
