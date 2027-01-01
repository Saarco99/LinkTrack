"use client";

import { useServerAction } from "@/components/use-server-action";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { CheckboxField, TextareaField } from "@/components/form-field";
import { idleFormState } from "@/lib/form";
import { UNSUBSCRIBE_URL_PLACEHOLDER } from "@/server/domain/deliverability-settings";
import { Button, buttonVariants } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { useFirstError } from "@/components/use-first-error";
import type { EmailAccountView } from "@/server/repositories/channel-accounts";
import {
  checkSenderDnsAction,
  saveDeliverabilitySettingsAction,
  type SenderDnsState,
} from "./actions";

const idleDnsState: SenderDnsState = { status: "idle" };

export function DeliverabilitySettingsForm({
  account,
  optOutLine,
  optOutLineEnabled,
}: {
  account: EmailAccountView;
  optOutLine: string;
  optOutLineEnabled: boolean;
}) {
  const t = useTranslations("emailAccount.deliverability");
  const errorText = useErrorText();
  const [values, saveAction, saving, notReached] = useServerAction(
    saveDeliverabilitySettingsAction,
    idleFormState,
  );
  const form = useFirstError(values);
  const [dns, checkDnsAction, checkingDns] = useServerAction(checkSenderDnsAction, idleDnsState);
  const [line, setLine] = useState(optOutLine);
  const [headerEnabled, setHeaderEnabled] = useState(account.listUnsubscribeHeader);
  const [lineEnabled, setLineEnabled] = useState(optOutLineEnabled);
  const lineError =
    values.status === "error" ? errorText(values.fieldErrors.optOutLine) : undefined;
  const formError =
    values.status === "error"
      ? values.formError === "noAccount"
        ? t("noAccount")
        : errorText(values.formError)
      : undefined;

  return (
    <section
      aria-labelledby="deliverability-heading"
      className="flex flex-col gap-4 border-t border-border pt-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h3 id="deliverability-heading" className="font-pixel text-lg text-signal">
            {t("title")}
          </h3>
          <p className="max-w-xl text-sm text-muted-foreground">{t("description")}</p>
        </div>
        <Link
          href="/help/inbox-placement"
          className={buttonVariants({ variant: "link", size: "sm" })}
        >
          {t("help")}
        </Link>
      </div>

      <p className="text-sm text-muted-foreground">
        {t("paceSummary", {
          cap: account.dailyCap,
          min: account.paceMinSeconds,
          max: account.paceMaxSeconds,
        })}
      </p>

      <form ref={form} action={saveAction} className="flex flex-col gap-4">
        <CheckboxField
          id="optOutLineEnabled"
          label={t("footerEnabledLabel")}
          hint={t("footerEnabledHint")}
          checked={lineEnabled}
          onChange={(event) => setLineEnabled(event.currentTarget.checked)}
        />
        {lineEnabled ? null : (
          <p role="note" className="border-s-2 border-signal ps-3 text-sm text-muted-foreground">
            {t("footerOffWarning")}
          </p>
        )}
        <TextareaField
          id="optOutLine"
          label={t("footerLabel")}
          hint={t("footerHint")}
          rows={3}
          value={line}
          onChange={(event) => setLine(event.currentTarget.value)}
          error={lineError}
        />
        {line.includes(UNSUBSCRIBE_URL_PLACEHOLDER) ? null : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => setLine(`${line.trimEnd()}\n${UNSUBSCRIBE_URL_PLACEHOLDER}`)}
          >
            {t("putLinkBack")}
          </Button>
        )}
        {/* Open when it is on, so a setting in use is never out of sight. */}
        <details open={account.listUnsubscribeHeader} className="text-sm">
          <summary className="tap-room cursor-pointer font-medium underline-offset-4 hover:underline">
            {t("advanced")}
          </summary>
          <div className="pt-3">
            <CheckboxField
              id="listUnsubscribeHeader"
              label={t("headerLabel")}
              hint={t("headerHint")}
              checked={headerEnabled}
              onChange={(event) => setHeaderEnabled(event.currentTarget.checked)}
            />
          </div>
        </details>
        {formError ? (
          <p role="alert" className="text-sm text-destructive">
            {formError}
          </p>
        ) : null}
        {values.status === "saved" && !notReached ? (
          <p role="status" className="text-sm text-success">
            {t("saved")}
          </p>
        ) : null}
        <Button type="submit" className="self-start" pending={saving}>
          {saving ? t("saving") : t("save")}
        </Button>
      </form>

      <details className="border-t border-border pt-4">
        <summary className="tap-room cursor-pointer text-sm font-medium underline-offset-4 hover:underline">
          {t("domainHeading")}
        </summary>
        <div className="flex flex-col gap-2 pt-3">
          <p className="text-sm text-muted-foreground">{t("domainDescription")}</p>
          <form action={checkDnsAction} className="flex flex-col items-start gap-2">
            <Button type="submit" variant="outline" size="sm" disabled={checkingDns}>
              {checkingDns ? t("checkingDomain") : t("checkDomain")}
            </Button>
            <div role="status" aria-live="polite">
              <DnsResult state={dns} />
            </div>
          </form>
        </div>
      </details>
    </section>
  );
}

function DnsResult({ state }: { state: SenderDnsState }) {
  const t = useTranslations("emailAccount.deliverability");
  if (state.status === "idle") return null;
  if (state.status === "error") return <p className="text-sm text-destructive">{t("noAccount")}</p>;
  if (state.result.kind === "provider") {
    return <p className="text-sm text-muted-foreground">{t("providerManaged")}</p>;
  }
  const { records } = state.result;
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {(["spf", "dkim", "dmarc"] as const).map((record) => (
        <li
          key={record}
          className={records[record] === "missing" ? "text-destructive" : "text-muted-foreground"}
        >
          {t(`records.${record}`)}: {t(`recordStatus.${records[record]}`)}
        </li>
      ))}
    </ul>
  );
}
