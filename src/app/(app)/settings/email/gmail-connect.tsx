"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { useFirstError } from "@/components/use-first-error";
import { idleFormState } from "@/lib/form";
import { cn } from "@/lib/utils";
import { PROVIDER_PRESETS } from "@/server/domain/email-providers";
import {
  disconnectGmailAction,
  saveGmailRepliesAction,
  startGmailConnectAction,
  type GmailDisconnectState,
} from "./actions";

type GmailErrorCode = "gmailOff" | "required" | "tooLong";
const gmailError = (code: string | undefined): GmailErrorCode | undefined =>
  code === "gmailOff" || code === "required" || code === "tooLong" ? code : undefined;

/**
 * The first choice on an empty Email settings page: one button to Google's
 * consent page. Phone first: one field, one big button.
 */
export function GmailConnectCard({ defaultName }: { defaultName: string }) {
  const t = useTranslations("emailAccount.gmail");
  const [state, formAction, pending] = useServerAction(startGmailConnectAction, idleFormState);
  const form = useFirstError(state);
  const failed = state.status === "error" ? state : null;
  const nameError = gmailError(failed?.fieldErrors.fromName);
  const formError = gmailError(failed?.formError);

  return (
    <section
      aria-labelledby="gmail-connect-heading"
      className="pixel-box flex max-w-xl flex-col gap-4 bg-card p-5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="gmail-connect-heading" className="font-pixel text-xl">
          {t("heading")}
        </h2>
        <span className="bg-success/15 px-2 py-0.5 text-xs font-medium text-success">
          {t("recommended")}
        </span>
      </div>
      <p className="text-sm">{t("intro")}</p>
      <p className="text-sm text-muted-foreground">{t("promise")}</p>
      <form ref={form} action={formAction} className="flex flex-col gap-4" noValidate>
        <FormError message={formError ? t(`errors.${formError}`) : null} />
        <FormField
          id="gmailFromName"
          name="fromName"
          label={t("fromName")}
          hint={t("fromNameHint")}
          defaultValue={failed?.values.fromName ?? defaultName}
          autoComplete="name"
          maxLength={100}
          error={nameError ? t(`errors.${nameError}`) : undefined}
        />
        <Button
          type="submit"
          size="lg"
          pending={pending}
          className="w-full sm:w-auto sm:self-start"
        >
          {pending ? t("connecting") : t("connect")}
        </Button>
      </form>
    </section>
  );
}

/** "Connect Gmail again" after Google withdrew the permission. */
export function GmailReconnectButton({ fromName }: { fromName: string }) {
  const t = useTranslations("emailAccount.gmail");
  const [state, formAction, pending] = useServerAction(startGmailConnectAction, idleFormState);
  const formError = state.status === "error" ? gmailError(state.formError) : undefined;
  return (
    <form action={formAction} className="flex flex-col items-start gap-2">
      <input type="hidden" name="fromName" value={fromName} />
      <Button type="submit" pending={pending}>
        {pending ? t("connecting") : t("reconnect")}
      </Button>
      <FormError message={formError ? t(`errors.${formError}`) : null} />
    </form>
  );
}

type RepliesErrorCode = "required" | "tooLong" | "credentialsUnreadable" | "noAccount";
const repliesError = (code: string | undefined): RepliesErrorCode | undefined =>
  code === "required" ||
  code === "tooLong" ||
  code === "credentialsUnreadable" ||
  code === "noAccount"
    ? code
    : undefined;

/**
 * The optional app password for looking for replies and bounces. The copy
 * promises no more than that: Gmail may replace the Message-ID they are
 * matched by (docs/PROJECT_CONTEXT.md §3.3).
 */
export function GmailRepliesForm({ repliesOn }: { repliesOn: boolean }) {
  const t = useTranslations("emailAccount.gmail.replies");
  const [state, formAction, pending] = useServerAction(saveGmailRepliesAction, idleFormState);
  const form = useFirstError(state);
  const failed = state.status === "error" ? state : null;
  const fieldError = repliesError(failed?.fieldErrors.appPassword);
  const formError = repliesError(failed?.formError);

  if (repliesOn) {
    return (
      <form action={formAction} className="flex flex-col items-start gap-2">
        <p className="text-sm">{t("on")}</p>
        <input type="hidden" name="intent" value="off" />
        <Button type="submit" variant="ghost" size="sm" pending={pending}>
          {pending ? t("saving") : t("turnOff")}
        </Button>
        <FormError message={formError ? t(`errors.${formError}`) : null} />
      </form>
    );
  }
  return (
    <section aria-labelledby="gmail-replies-heading" className="flex flex-col gap-3">
      <h3 id="gmail-replies-heading" className="font-medium">
        {t("heading")}
      </h3>
      <p className="text-sm text-muted-foreground">{t("why")}</p>
      <ol className="flex list-decimal flex-col gap-1 ps-5 text-sm">
        <li>{t("step1")}</li>
        <li>{t("step2")}</li>
        <li>{t("step3")}</li>
      </ol>
      <a
        href={PROVIDER_PRESETS.gmail.appPasswordUrl}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(buttonVariants({ variant: "outline" }), "self-start")}
      >
        {t("openPage")}
      </a>
      <form ref={form} action={formAction} className="flex flex-col gap-3" noValidate>
        <FormError message={formError ? t(`errors.${formError}`) : null} />
        <FormField
          id="gmailAppPassword"
          name="appPassword"
          type="password"
          label={t("appPassword")}
          autoComplete="new-password"
          maxLength={500}
          error={fieldError ? t(`errors.${fieldError}`) : undefined}
        />
        <Button type="submit" variant="outline" pending={pending} className="self-start">
          {pending ? t("saving") : t("save")}
        </Button>
      </form>
    </section>
  );
}

const idleDisconnect: GmailDisconnectState = { status: "idle" };

export function GmailDisconnectButton() {
  const t = useTranslations("emailAccount.gmail.disconnect");
  const [state, formAction, pending] = useServerAction(disconnectGmailAction, idleDisconnect);
  return (
    <form action={formAction} className="flex flex-col items-start gap-2">
      <Button type="submit" variant="outline" pending={pending}>
        {pending ? t("working") : t("button")}
      </Button>
      <p className="text-xs text-muted-foreground">{t("hint")}</p>
      <div role="status" className="text-sm">
        {state.status === "error" ? <p className="text-destructive">{t("noGmail")}</p> : null}
      </div>
    </form>
  );
}
