import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { requireMember } from "@/server/auth/session";
import { EMAIL_ACCOUNT_DEFAULTS } from "@/server/domain/email-account";
import { getEmailAccount, type EmailAccountView } from "@/server/repositories/channel-accounts";
import { AccountChecks } from "./account-checks";
import { EmailAccountForm, type EmailAccountFormValues } from "./email-account-form";

export default async function EmailSettingsPage() {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{t("emailAccount.title")}</h1>
        <p className="text-muted-foreground">{t("emailAccount.description")}</p>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">{t("common.loading")}</p>}>
        <EmailContent />
      </Suspense>
    </>
  );
}

// Passwords are not part of the view, so the form never receives them.
function formValues(account: EmailAccountView | null): EmailAccountFormValues {
  const defaults = EMAIL_ACCOUNT_DEFAULTS;
  return {
    fromName: account?.fromName ?? "",
    fromEmail: account?.fromEmail ?? "",
    smtpHost: account?.smtp.host ?? "",
    smtpPort: String(account?.smtp.port ?? defaults.smtpPort),
    smtpSecurity: account?.smtp.security ?? defaults.smtpSecurity,
    smtpUsername: account?.smtp.username ?? "",
    imapHost: account?.imap?.host ?? "",
    imapPort: account?.imap?.port.toString() ?? "",
    imapSecurity: account?.imap?.security ?? defaults.imapSecurity,
    imapUsername: account?.imap?.username ?? "",
    dailyCap: String(account?.dailyCap ?? defaults.dailyCap),
    paceMinSeconds: String(account?.paceMinSeconds ?? defaults.paceMinSeconds),
    paceMaxSeconds: String(account?.paceMaxSeconds ?? defaults.paceMaxSeconds),
  };
}

async function EmailContent() {
  const { user, membership } = await requireMember();
  const account = await getEmailAccount(membership.workspaceId);
  return (
    <>
      <EmailAccountForm
        initial={formValues(account)}
        stored={account && { smtp: true, imap: account.imap !== null }}
      />
      {account ? (
        <AccountChecks ownAddress={user.email} verified={account.lastVerifiedAt !== null} />
      ) : null}
    </>
  );
}
