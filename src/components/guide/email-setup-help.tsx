import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import { messageList } from "@/lib/message-list";
import { cn } from "@/lib/utils";
import { GUIDED_PROVIDERS, PROVIDER_PRESETS } from "@/server/domain/email-providers";

const SETTINGS = ["server", "port", "security", "username", "password", "replies"] as const;

/** Results the Test connection button can show, with a fix an artist can do. */
const PROBLEMS = [
  "auth_failed",
  "host_not_found",
  "unreachable",
  "timeout",
  "tls_error",
  "sender_refused",
] as const;
const MORE_PROBLEMS = ["noAppPasswords", "stoppedWorking", "noTestEmail"] as const;

/**
 * What SMTP is and how to connect an email account, for artists who never
 * heard of it. One copy, shown signed out at /guide/email and inside the app
 * at /help/email. Provider facts: docs/PROJECT_CONTEXT.md §3.3.
 */
export async function EmailSetupHelp() {
  const [t, account] = await Promise.all([
    getTranslations("help.emailSetup"),
    getTranslations("emailAccount"),
  ]);
  const list = (key: "what.points" | "start.steps" | "other.steps" | "limits.points") =>
    messageList(t.raw(key));

  return (
    <div className="flex max-w-3xl flex-col gap-10">
      <Part id="what" title={t("what.title")}>
        <Points items={list("what.points")} />
      </Part>

      <Part id="start" title={t("start.title")}>
        <Steps label={t("stepsLabel")} items={list("start.steps")} />
      </Part>

      <Part id="app-password" title={t("appPassword.title")}>
        <p className="text-muted-foreground">{t("appPassword.intro")}</p>
        <div className="flex flex-col gap-5">
          {GUIDED_PROVIDERS.map((provider) => (
            <section
              key={provider}
              id={provider}
              aria-labelledby={`${provider}-title`}
              className="flex scroll-mt-6 flex-col gap-4 pixel-box border bg-card p-5"
            >
              <h3 id={`${provider}-title`} className="font-pixel text-lg text-signal">
                {account(`guided.providers.${provider}`)}
              </h3>
              <Steps
                label={t("stepsLabel")}
                items={messageList(t.raw(`appPassword.${provider}.steps`))}
              />
              <p className="text-sm text-muted-foreground">{t(`appPassword.${provider}.note`)}</p>
              <a
                href={PROVIDER_PRESETS[provider].appPasswordUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(
                  buttonVariants({ variant: "outline" }),
                  "h-auto min-h-9 self-start py-2 whitespace-normal",
                )}
              >
                {account(`guided.openPage.${provider}`)}
              </a>
            </section>
          ))}
        </div>
      </Part>

      <Part id="outlook" title={t("outlook.title")}>
        <p className="text-muted-foreground">{t("outlook.body")}</p>
      </Part>

      <Part id="other" title={t("other.title")}>
        <p className="text-muted-foreground">{t("other.intro")}</p>
        <Steps label={t("stepsLabel")} items={list("other.steps")} />
        <dl className="flex flex-col divide-y divide-border pixel-box border px-4">
          {SETTINGS.map((setting) => (
            <div key={setting} className="grid gap-1 py-3 sm:grid-cols-[11rem_1fr] sm:gap-4">
              <dt className="font-medium">{t(`other.settings.${setting}.name`)}</dt>
              <dd className="text-sm text-muted-foreground">
                {t(`other.settings.${setting}.meaning`)}
              </dd>
            </div>
          ))}
        </dl>
      </Part>

      <Part id="limits" title={t("limits.title")}>
        <Points items={list("limits.points")} />
      </Part>

      <Part id="problems" title={t("problems.title")}>
        <p className="text-muted-foreground">{t("problems.intro")}</p>
        <dl className="flex flex-col divide-y divide-border pixel-box border px-4">
          {PROBLEMS.map((problem) => (
            <Problem key={problem} name={account(`results.${problem}`)}>
              {t(`problems.fixes.${problem}`)}
            </Problem>
          ))}
          {MORE_PROBLEMS.map((problem) => (
            <Problem key={problem} name={t(`problems.more.${problem}.name`)}>
              {t(`problems.more.${problem}.fix`)}
            </Problem>
          ))}
        </dl>
      </Part>
    </div>
  );
}

function Part({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="flex scroll-mt-6 flex-col gap-4">
      <h2 id={`${id}-title`} className="font-pixel text-2xl text-balance">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Points({ items }: { items: readonly string[] }) {
  return (
    <ul className="flex flex-col gap-2">
      {items.map((item, index) => (
        <li key={index} className="flex gap-2">
          <span aria-hidden className="text-primary">
            ▸
          </span>
          <span className="min-w-0">{item}</span>
        </li>
      ))}
    </ul>
  );
}

/** Numbered steps, drawn the same way in the whole guide. */
export function Steps({ label, items }: { label: string; items: readonly string[] }) {
  return (
    <ol aria-label={label} className="flex max-w-3xl flex-col gap-2">
      {items.map((item, index) => (
        <li key={index} className="flex gap-3">
          <span
            aria-hidden
            className="grid size-6 shrink-0 place-items-center bg-secondary font-pixel text-xs text-signal"
          >
            {index + 1}
          </span>
          <span className="min-w-0">{item}</span>
        </li>
      ))}
    </ol>
  );
}

function Problem({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 py-3">
      <dt className="font-medium">{name}</dt>
      <dd className="text-sm text-muted-foreground">{children}</dd>
    </div>
  );
}
