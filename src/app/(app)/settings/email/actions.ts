"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { fieldErrorsOf, readForm, type FormState } from "@/lib/form";
import type { ConnectionCheck } from "@/server/channels/mail-failures";
import type { DeliveryFailureCode } from "@/server/channels/types";
import { requireMember } from "@/server/auth/session";
import {
  EMAIL_ACCOUNT_FIELDS,
  EMAIL_ACCOUNT_PASSWORD_FIELDS,
  emailAccountInputSchema,
} from "@/server/domain/email-account";
import {
  GUIDED_PROVIDERS,
  guidedAccountInput,
  type GuidedProvider,
} from "@/server/domain/email-providers";
import {
  deliverabilitySettingsSchema,
  UNSUBSCRIBE_URL_PLACEHOLDER,
} from "@/server/domain/deliverability-settings";
import { decideDailyDigestChange, type DailyDigestChangeError } from "@/server/domain/daily-digest";
import { getEmailAccount, saveEmailAccount } from "@/server/repositories/channel-accounts";
import {
  sendTestEmail,
  testEmailAccountConnection,
  type AccountProblem,
} from "@/server/services/email-account";
import { saveDeliverabilitySettings } from "@/server/repositories/deliverability-settings";
import { saveDailyDigestPreference } from "@/server/repositories/daily-digest";
import { checkSenderDns, type SenderDnsCheck } from "@/server/services/sender-dns";
import { systemMailEnabled } from "@/server/services/system-mail";

export async function saveEmailAccountAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user, membership } = await requireMember();
  const existing = await getEmailAccount(membership.workspaceId);
  // `values` goes back to the browser to refill the form, so it never holds
  // the passwords. They are read as typed: spaces can be part of one.
  const { values, input } = readForm(formData, EMAIL_ACCOUNT_FIELDS);
  for (const name of EMAIL_ACCOUNT_PASSWORD_FIELDS) {
    const password = formData.get(name);
    if (typeof password === "string" && password !== "") input[name] = password;
  }
  const stored = existing && { smtp: true, imap: existing.imap !== null };
  const parsed = emailAccountInputSchema(stored).safeParse(input);
  if (!parsed.success) return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  const result = await saveEmailAccount(membership.workspaceId, user.id, parsed.data);
  if (!result.ok) {
    return {
      status: "error",
      values,
      fieldErrors: {},
      formError: result.error === "credentials_unreadable" ? "credentialsUnreadable" : "required",
    };
  }
  // The page shows the saved account as a card, with the checks next to it.
  redirect("/settings/email");
}

const GUIDED_FIELDS = ["provider", "fromName", "fromEmail"] as const;

function isGuidedProvider(value: string | undefined): value is GuidedProvider {
  return (GUIDED_PROVIDERS as readonly string[]).includes(value ?? "");
}

/**
 * The guided setup: provider, name, address and one app password. Server
 * settings come from the provider's preset, then go through the same checks
 * as the full form, so both paths store exactly the same kind of account.
 */
export async function saveGuidedEmailAccountAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user, membership } = await requireMember();
  const { values, input } = readForm(formData, GUIDED_FIELDS);
  if (!isGuidedProvider(input.provider)) {
    return { status: "error", values, fieldErrors: { provider: "invalidChoice" } };
  }
  const existing = await getEmailAccount(membership.workspaceId);
  const appPassword = formData.get("appPassword");
  const fields = guidedAccountInput(input.provider, {
    fromName: input.fromName,
    fromEmail: input.fromEmail,
    appPassword: typeof appPassword === "string" ? appPassword : undefined,
  });
  // A stored password is reused only while the address stays the same.
  const sameAddress = existing?.fromEmail === fields.fromEmail;
  const stored = existing && sameAddress ? { smtp: true, imap: existing.imap !== null } : null;
  const parsed = emailAccountInputSchema(stored).safeParse(fields);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const [field, code] of Object.entries(fieldErrorsOf(parsed.error))) {
      if (field === "fromName" || field === "fromEmail") fieldErrors[field] ??= code;
      else if (field === "smtpPassword" || field === "imapPassword") {
        fieldErrors.appPassword ??= code;
      } else if (field === "smtpUsername" || field === "imapUsername") {
        fieldErrors.fromEmail ??= code;
      } else fieldErrors.form ??= code;
    }
    const { form, ...rest } = fieldErrors;
    return { status: "error", values, fieldErrors: rest, formError: form };
  }
  const result = await saveEmailAccount(membership.workspaceId, user.id, parsed.data);
  if (!result.ok) {
    return {
      status: "error",
      values,
      fieldErrors: result.error === "credentials_unreadable" ? { appPassword: "required" } : {},
      formError: result.error === "credentials_unreadable" ? undefined : "generic",
    };
  }
  // The page shows the saved account as a card, with the checks next to it.
  redirect("/settings/email");
}

export type ConnectionTestState =
  | { status: "idle" }
  | { status: "done"; smtp: ConnectionCheck; imap: ConnectionCheck | null }
  | { status: "error"; error: AccountProblem };

export async function testConnectionAction(): Promise<ConnectionTestState> {
  const { membership } = await requireMember();
  const result = await testEmailAccountConnection(membership.workspaceId);
  if (!result.ok) return { status: "error", error: result.error };
  refresh();
  return { status: "done", smtp: result.smtp, imap: result.imap };
}

export type TestEmailState =
  | { status: "idle" }
  | { status: "sent" }
  | { status: "error"; error: AccountProblem | "too_soon" }
  /** `mayHaveArrived`: the connection broke after the message went out. */
  | { status: "failed"; code: DeliveryFailureCode; mayHaveArrived: boolean };

export async function sendTestEmailAction(): Promise<TestEmailState> {
  const { user, membership } = await requireMember();
  const t = await getTranslations("emailAccount.testEmail");
  const result = await sendTestEmail(
    membership.workspaceId,
    { userId: user.id, email: user.email, name: user.name },
    (account) => ({
      subject: t("subject"),
      body: [
        t("body", {
          name: user.name,
          host: account.host,
          fromName: account.fromName,
          fromEmail: account.fromEmail,
        }),
        account.optOutLine === null
          ? t("footerOff")
          : t("footerPreview", {
              line: account.optOutLine.replace(
                UNSUBSCRIBE_URL_PLACEHOLDER,
                t("privateLinkPlaceholder"),
              ),
            }),
        account.listUnsubscribeHeader ? t("headerEnabled") : t("headerDisabled"),
      ].join("\n\n"),
    }),
  );
  if (result.ok) return { status: "sent" };
  if (result.error !== "not_sent") return { status: "error", error: result.error };
  return {
    status: "failed",
    code: result.outcome.code,
    mayHaveArrived: result.outcome.kind === "unknown",
  };
}

export async function saveDeliverabilitySettingsAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user, membership } = await requireMember();
  const { values, input } = readForm(formData, ["optOutLine"] as const);
  const parsed = deliverabilitySettingsSchema.safeParse({
    listUnsubscribeHeader: formData.get("listUnsubscribeHeader") === "on",
    optOutLineEnabled: formData.get("optOutLineEnabled") === "on",
    optOutLine: input.optOutLine,
  });
  if (!parsed.success) {
    return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  }
  const saved = await saveDeliverabilitySettings(membership.workspaceId, user.id, parsed.data);
  if (!saved) return { status: "error", values, fieldErrors: {}, formError: "noAccount" };
  refresh();
  return { status: "saved" };
}

export type SenderDnsState =
  | { status: "idle" }
  | { status: "checked"; result: SenderDnsCheck }
  | { status: "error"; error: "noAccount" };

export async function checkSenderDnsAction(
  _previous: SenderDnsState,
  _formData: FormData,
): Promise<SenderDnsState> {
  void _previous;
  void _formData;
  const { membership } = await requireMember();
  const account = await getEmailAccount(membership.workspaceId);
  if (!account) return { status: "error", error: "noAccount" };
  return { status: "checked", result: await checkSenderDns(account.fromEmail) };
}

export type DailyDigestState =
  | { status: "idle" }
  | { status: "saved"; enabled: boolean }
  | { status: "error"; error: DailyDigestChangeError | "notFound" };

export async function saveDailyDigestAction(
  _previous: DailyDigestState,
  formData: FormData,
): Promise<DailyDigestState> {
  const { user, membership } = await requireMember();
  const change = decideDailyDigestChange({
    role: membership.role,
    mailerEnabled: systemMailEnabled(),
    value: formData.get("enabled"),
  });
  if (!change.ok) return { status: "error", error: change.error };
  const saved = await saveDailyDigestPreference(membership.workspaceId, user.id, change.enabled);
  if (!saved) return { status: "error", error: "notFound" };
  refresh();
  return { status: "saved", enabled: change.enabled };
}
