import { PageTitle } from "@/components/page-title";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { requireMember } from "@/server/auth/session";
import { EMAIL_ACCOUNT_DEFAULTS } from "@/server/domain/email-account";
import { detectProvider, presetOf } from "@/server/domain/email-providers";
import { getEmailAccount, type EmailAccountView } from "@/server/repositories/channel-accounts";
import { AccountChecks } from "./account-checks";
import { EmailAccountForm, type EmailAccountFormValues } from "./email-account-form";
import { GuidedEmailForm } from "./guided-email-form";

export default async function EmailSettingsPage({ searchParams }: PageProps<"/settings/email">) {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-col gap-1">
        <PageTitle tagline="email">{t("emailAccount.title")}</PageTitle>
        <p className="text-muted-foreground">{t("emailAccount.description")}</p>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">{t("common.loading")}</p>}>
        <EmailContent searchParams={searchParams} />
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

async function EmailContent({ searchParams }: Pick<PageProps<"/settings/email">, "searchParams">) {
  const [{ user, membership }, params, t] = await Promise.all([
    requireMember(),
    searchParams,
    getTranslations("emailAccount.guided"),
  ]);
  const account = await getEmailAccount(membership.workspaceId);
  const preset = account ? presetOf(account.smtp) : null;
  // The simple setup unless asked for, or the saved account uses custom servers.
  const advanced = params.setup === "advanced" || (account !== null && preset === null);
  const detected = detectProvider(user.email);
  return (
    <>
      {advanced ? (
        <>
          <EmailAccountForm
            initial={formValues(account)}
            stored={account && { smtp: true, imap: account.imap !== null }}
          />
          <Link
            href="/settings/email"
            className="text-sm text-muted-foreground hover:text-foreground"
          >
            {t("backToGuided")}
          </Link>
        </>
      ) : (
        <GuidedEmailForm
          initial={{
            provider: preset ?? (detected && detected !== "outlook" ? detected : ""),
            fromName: account?.fromName ?? user.name,
            fromEmail: account?.fromEmail ?? user.email,
          }}
          passwordSaved={account !== null}
        />
      )}
      {account ? (
        <AccountChecks ownAddress={user.email} verified={account.lastVerifiedAt !== null} />
      ) : null}
    </>
  );
}
