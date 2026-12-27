import { PageTitle } from "@/components/page-title";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { requireMember } from "@/server/auth/session";
import { EMAIL_ACCOUNT_DEFAULTS } from "@/server/domain/email-account";
import { PixelIcon } from "@/components/pixel/icons";
import { PageLoading } from "@/components/pixel/page-loading";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { detectProvider, presetOf, type GuidedProvider } from "@/server/domain/email-providers";
import {
  getEmailAccount,
  GMAIL_DISCONNECTED,
  type EmailAccountView,
} from "@/server/repositories/channel-accounts";
import { gmailConnectEnabled } from "@/server/services/gmail-connect";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  GmailConnectCard,
  GmailDisconnectButton,
  GmailReconnectButton,
  GmailRepliesForm,
} from "./gmail-connect";
import { AccountChecks } from "./account-checks";
import { EmailAccountForm, type EmailAccountFormValues } from "./email-account-form";
import { GuidedEmailForm } from "./guided-email-form";
import {
  getWorkspaceOptOut,
  type WorkspaceOptOut,
} from "@/server/repositories/deliverability-settings";
import { DeliverabilitySettingsForm } from "./deliverability-settings-form";
import { EmailButtonsSettings } from "./email-buttons-settings";
import { lowestPlanWith } from "@/server/domain/plans";
import { getEmailButtons } from "@/server/repositories/email-buttons";
import { isPersonalCopy } from "@/server/services/licence";
import { planNames } from "@/server/services/plan-names";
import { getDailyDigestPreference } from "@/server/repositories/daily-digest";
import { getWorkspaceTimeZone } from "@/server/repositories/workspace-time-zone";
import { systemMailEnabled } from "@/server/services/system-mail";
import { DailyDigestSettings } from "./daily-digest-settings";

export default async function EmailSettingsPage({ searchParams }: PageProps<"/settings/email">) {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-col gap-1">
        <PageTitle tagline="email">{t("emailAccount.title")}</PageTitle>
        <p className="text-muted-foreground">{t("emailAccount.description")}</p>
        <Link
          href="/help/email"
          className="tap-room self-start text-sm text-primary underline underline-offset-4"
        >
          {t("emailAccount.setupHelp")}
        </Link>
      </div>
      <Suspense fallback={<PageLoading>{t("common.loading")}</PageLoading>}>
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
    smtpHost: account?.smtp?.host ?? "",
    smtpPort: String(account?.smtp?.port ?? defaults.smtpPort),
    smtpSecurity: account?.smtp?.security ?? defaults.smtpSecurity,
    smtpUsername: account?.smtp?.username ?? "",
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
  const [account, optOut, dailyDigestEnabled, timeZone, buttonsOn, names] = await Promise.all([
    getEmailAccount(membership.workspaceId),
    getWorkspaceOptOut(membership.workspaceId),
    getDailyDigestPreference(membership.workspaceId),
    getWorkspaceTimeZone(membership.workspaceId),
    getEmailButtons(membership.workspaceId),
    planNames(),
  ]);
  if (dailyDigestEnabled === null) throw new Error("workspace daily digest setting is missing");
  // Digests go out through the instance mailer: without one, there is nothing to turn on.
  const digestSettings = systemMailEnabled() ? (
    <DailyDigestSettings
      enabled={dailyDigestEnabled}
      timeZone={timeZone}
      canChange={membership.role === "owner"}
    />
  ) : null;
  const preset = account?.smtp ? presetOf(account.smtp) : null;
  const setup = typeof params.setup === "string" ? params.setup : null;
  const gmailOn = gmailConnectEnabled();
  const notice = <GmailNotice outcome={params.gmail} />;
  // After "Disconnect" the account waits, but the page starts over.
  const disconnected =
    account?.method === "gmail" &&
    account.status === "paused" &&
    account.lastError === GMAIL_DISCONNECTED;
  // A saved account shows as a card until the artist chooses to change it.
  if (account && !disconnected && setup === null) {
    if (optOut === null) throw new Error("workspace opt-out wording is missing");
    return (
      <>
        {notice}
        <ConnectedEmail
          account={account}
          provider={preset}
          ownAddress={user.email}
          optOut={optOut}
        />
        <EmailButtonsSettings
          on={buttonsOn}
          planName={names[lowestPlanWith("emailButtons")]}
          personalCopy={isPersonalCopy()}
        />
        {digestSettings}
      </>
    );
  }
  // One button first, when the site offers it; app passwords are "other ways".
  if (gmailOn && setup === null) {
    return (
      <>
        {notice}
        {disconnected ? (
          <p className="max-w-xl text-sm text-muted-foreground">{t("gmailDisconnected")}</p>
        ) : null}
        <GmailConnectCard defaultName={account?.fromName ?? user.name} />
        <Link
          href="/settings/email?setup=guided"
          className="tap-room text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          {t("otherWays")}
        </Link>
        {digestSettings}
      </>
    );
  }
  // The simple setup unless asked for, or the saved account uses custom servers.
  const advanced =
    setup === "advanced" || (setup !== "guided" && account?.method === "smtp" && preset === null);
  const detected = detectProvider(user.email);
  if (advanced) {
    return (
      <>
        <EmailAccountForm
          initial={formValues(account)}
          stored={account && { smtp: account.method === "smtp", imap: account.imap !== null }}
        />
        <div className="flex flex-wrap items-center gap-4">
          {account ? (
            <Link href="/settings/email" className={buttonVariants({ variant: "ghost" })}>
              {t("cancel")}
            </Link>
          ) : null}
          <Link
            href="/settings/email?setup=guided"
            className="tap-room text-sm text-muted-foreground hover:text-foreground"
          >
            {t("backToGuided")}
          </Link>
        </div>
        {digestSettings}
      </>
    );
  }
  return (
    <>
      {notice}
      <GuidedEmailForm
        initial={{
          provider: preset ?? (detected && detected !== "outlook" ? detected : ""),
          fromName: account?.fromName ?? user.name,
          fromEmail: account?.fromEmail ?? user.email,
        }}
        passwordSaved={account?.method === "smtp"}
        canCancel={account !== null && !disconnected}
      />
      {gmailOn ? (
        <Link
          href="/settings/email"
          className="tap-room text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          {t("backToGmail")}
        </Link>
      ) : null}
      {digestSettings}
    </>
  );
}

const GMAIL_NOTICES = [
  "connected",
  "disconnected",
  "not_revoked",
  "off",
  "cancelled",
  "expired",
  "mismatch",
  "scope_missing",
  "no_refresh_token",
  "email_unconfirmed",
  "failed",
] as const;
type GmailNoticeCode = (typeof GMAIL_NOTICES)[number];

/** What happened on Google's page, after it sent the artist back. */
async function GmailNotice({ outcome }: { outcome: string | string[] | undefined }) {
  const t = await getTranslations("emailAccount.gmail.notices");
  const code = GMAIL_NOTICES.find((known) => known === outcome) as GmailNoticeCode | undefined;
  if (code === undefined) return null;
  const good = code === "connected" || code === "disconnected";
  return (
    <Alert variant={good ? "default" : "destructive"} className="max-w-xl" role="status">
      <AlertDescription>{t(code)}</AlertDescription>
    </Alert>
  );
}

async function ConnectedEmail({
  account,
  provider,
  ownAddress,
  optOut,
}: {
  account: EmailAccountView;
  provider: GuidedProvider | null;
  ownAddress: string;
  optOut: WorkspaceOptOut;
}) {
  const t = await getTranslations("emailAccount");
  const state =
    account.status === "error" ? "problem" : account.lastVerifiedAt ? "connected" : "untested";
  const gmail = account.method === "gmail";
  // Google withdrew the permission: only connecting again helps.
  const needsReconnect =
    gmail &&
    state === "problem" &&
    (account.lastError === "access_revoked" || account.lastError === "auth_failed");
  return (
    <section
      aria-labelledby="connected-heading"
      className="pixel-box flex max-w-xl flex-col gap-5 bg-card p-5"
    >
      <div className="flex items-start gap-4">
        <span
          aria-hidden
          className={cn(
            "grid size-12 shrink-0 place-items-center text-2xl",
            state === "connected" && "bg-success/15 text-success",
            state === "untested" && "bg-signal/15 text-signal",
            state === "problem" && "bg-destructive/15 text-destructive",
          )}
        >
          <PixelIcon name={state === "connected" ? "check" : "mail"} />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <h2
            id="connected-heading"
            className={cn(
              "font-pixel text-xl",
              state === "connected" && "neon-text text-success",
              state === "untested" && "text-signal",
              state === "problem" && "text-destructive",
            )}
          >
            {t(`connected.state.${state}`)}
          </h2>
          <p className="font-medium break-words">
            {t("connected.sender", { name: account.fromName, email: account.fromEmail })}
          </p>
          <p className="text-sm text-muted-foreground">
            {gmail
              ? t("gmail.through")
              : provider
                ? t("connected.through", { service: t(`guided.providers.${provider}`) })
                : t("connected.through", { service: account.smtp?.host ?? "" })}{" "}
            {gmail
              ? t(account.imap ? "gmail.repliesOn" : "gmail.repliesOff")
              : t(account.imap ? "connected.repliesOn" : "connected.repliesOff")}
          </p>
          <p className="text-sm text-muted-foreground">
            {needsReconnect ? t("gmail.problemHint") : t(`connected.hint.${state}`)}
          </p>
        </div>
      </div>
      {needsReconnect ? <GmailReconnectButton fromName={account.fromName} /> : null}
      <AccountChecks ownAddress={ownAddress} connectionTest={!gmail} />
      {gmail ? <GmailRepliesForm repliesOn={account.imap !== null} /> : null}
      <DeliverabilitySettingsForm
        account={account}
        optOutLine={optOut.wording}
        optOutLineEnabled={optOut.enabled}
      />
      {gmail ? <GmailDisconnectButton /> : null}
      <Link
        href={gmail ? "/settings/email?setup=guided" : "/settings/email?setup=edit"}
        className="tap-room self-start text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      >
        {gmail ? t("gmail.useAppPassword") : t("connected.change")}
      </Link>
    </section>
  );
}
