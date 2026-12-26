"use server";

import { refresh } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { env } from "@/lib/env";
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
import {
  getEmailAccount,
  saveEmailAccount,
  saveGmailReplyPassword,
} from "@/server/repositories/channel-accounts";
import { normalizeSingleLineText } from "@/server/domain/contacts/normalize";
import { gmailClient } from "@/server/services/email-adapters";
import {
  beginGmailConnect,
  disconnectGmail,
  GMAIL_CALLBACK_PATH,
  GMAIL_STATE_COOKIE,
  GMAIL_STATE_MAX_AGE_SECONDS,
  gmailConnectEnabled,
  gmailRedirectUri,
  revokeReplacedGmail,
} from "@/server/services/gmail-connect";
import {
  sendTestEmail,
  testEmailAccountConnection,
  type AccountProblem,
} from "@/server/services/email-account";
import { saveDeliverabilitySettings } from "@/server/repositories/deliverability-settings";
import { saveDailyDigestPreference } from "@/server/repositories/daily-digest";
import { saveEmailButtons } from "@/server/services/email-buttons";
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
  // A connected Gmail has no SMTP password to keep.
  const stored = existing && {
    smtp: existing.method === "smtp",
    imap: existing.imap !== null,
  };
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
  await revokeReplacedGmail(result.replacedGmailToken);
  // Campaign pages kept open in the browser learn that email can be sent now.
  refresh();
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
  const stored =
    existing && sameAddress
      ? { smtp: existing.method === "smtp", imap: existing.imap !== null }
      : null;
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
  await revokeReplacedGmail(result.replacedGmailToken);
  // Campaign pages kept open in the browser learn that email can be sent now.
  refresh();
  // The page shows the saved account as a card, with the checks next to it.
  redirect("/settings/email");
}

const gmailNameSchema = z
  .string({ error: "required" })
  .max(100, { error: "tooLong" })
  .transform(normalizeSingleLineText)
  .pipe(z.string().min(1, { error: "required" }));

/**
 * "Connect Gmail": keeps the state and PKCE verifier in a short-lived,
 * encrypted, HttpOnly cookie scoped to the callback, then sends the artist
 * to Google. SameSite=Lax, because Google's redirect back is a top-level GET.
 */
export async function startGmailConnectAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user, membership } = await requireMember();
  const { values, input } = readForm(formData, ["fromName"] as const);
  const client = gmailClient();
  if (!gmailConnectEnabled() || client === null) {
    return { status: "error", values, fieldErrors: {}, formError: "gmailOff" };
  }
  const name = gmailNameSchema.safeParse(input.fromName);
  if (!name.success) {
    return {
      status: "error",
      values,
      fieldErrors: { fromName: name.error.issues[0]?.message ?? "required" },
    };
  }
  const start = beginGmailConnect(client, {
    workspaceId: membership.workspaceId,
    userId: user.id,
    fromName: name.data,
    redirectUri: gmailRedirectUri(),
  });
  (await cookies()).set(GMAIL_STATE_COOKIE, start.cookie, {
    httpOnly: true,
    secure: env().APP_URL.startsWith("https:"),
    sameSite: "lax",
    path: GMAIL_CALLBACK_PATH,
    maxAge: GMAIL_STATE_MAX_AGE_SECONDS,
  });
  redirect(start.url);
}

export type GmailDisconnectState = { status: "idle" } | { status: "error"; error: "no_gmail" };

export async function disconnectGmailAction(): Promise<GmailDisconnectState> {
  const { user, membership } = await requireMember();
  const result = await disconnectGmail(membership.workspaceId, user.id);
  if (!result.ok) return { status: "error", error: result.error };
  // Deleted here either way. If Google could not be told, the page says where
  // the artist can remove the permission.
  redirect(`/settings/email?gmail=${result.revokedAtGoogle ? "disconnected" : "not_revoked"}`);
}

/** Reply detection for a connected Gmail: an app password for IMAP, or off. */
export async function saveGmailRepliesAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user, membership } = await requireMember();
  const turnOff = formData.get("intent") === "off";
  const raw = formData.get("appPassword");
  // Google shows app passwords in groups of four; the spaces are not part of it.
  const appPassword = typeof raw === "string" ? raw.replace(/\s+/g, "") : "";
  if (!turnOff && appPassword === "") {
    return { status: "error", values: {}, fieldErrors: { appPassword: "required" } };
  }
  if (appPassword.length > 500) {
    return { status: "error", values: {}, fieldErrors: { appPassword: "tooLong" } };
  }
  const result = await saveGmailReplyPassword(
    membership.workspaceId,
    user.id,
    turnOff ? null : appPassword,
  );
  if (!result.ok) {
    return {
      status: "error",
      values: {},
      fieldErrors: {},
      formError: result.error === "credentials_unreadable" ? "credentialsUnreadable" : "noAccount",
    };
  }
  refresh();
  return { status: "saved" };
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
        account.host === null
          ? t("bodyGmail", {
              name: user.name,
              fromName: account.fromName,
              fromEmail: account.fromEmail,
            })
          : t("body", {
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

export type EmailButtonsState = { status: "idle" } | { status: "error"; error: "plan_needed" };

const emailButtonsSchema = z.enum(["on", "off"]);

/** "Use buttons" or "Send plain text only". Turning them on needs Pro. */
export async function saveEmailButtonsAction(
  _previous: EmailButtonsState,
  formData: FormData,
): Promise<EmailButtonsState> {
  const { membership } = await requireMember();
  const parsed = emailButtonsSchema.safeParse(formData.get("buttons"));
  if (!parsed.success) return { status: "idle" };
  const saved = await saveEmailButtons(membership.workspaceId, parsed.data === "on");
  if (!saved.ok) return { status: "error", error: saved.error };
  refresh();
  return { status: "idle" };
}
