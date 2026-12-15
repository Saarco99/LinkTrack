"use server";

import { refresh } from "next/cache";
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
import { getEmailAccount, saveEmailAccount } from "@/server/repositories/channel-accounts";
import {
  sendTestEmail,
  testEmailAccountConnection,
  type AccountProblem,
} from "@/server/services/email-account";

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
      body: t("body", { name: user.name, ...account }),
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
