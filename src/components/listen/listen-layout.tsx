import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

export function ListenShell({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-6 py-10">
      {children}
    </main>
  );
}

/**
 * The one answer for malformed, unknown, expired and revoked links, so they
 * cannot be told apart (CLAUDE.md §10).
 */
export async function LinkUnavailable() {
  const t = await getTranslations("listen.unavailable");
  return (
    <ListenShell>
      <div className="flex flex-col gap-3">
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        <p className="text-muted-foreground">{t("description")}</p>
      </div>
    </ListenShell>
  );
}

/**
 * The first-party tracking notice (ADR-0002 §8, PROJECT_CONTEXT §7) and the
 * opt-out link. Plain anchors: nothing on these pages is prefetched.
 */
export async function ListenFooter({ token }: { token: string }) {
  const t = await getTranslations("listen.notice");
  return (
    <footer className="mt-auto flex flex-col gap-2 border-t border-border pt-6 text-xs text-muted-foreground">
      <p>
        {t("tracking")}{" "}
        <a
          href={`/l/${token}/privacy`}
          className="underline underline-offset-4 hover:text-foreground"
        >
          {t("privacyLink")}
        </a>
      </p>
      <p>
        <a
          href={`/l/${token}/opt-out`}
          className="underline underline-offset-4 hover:text-foreground"
        >
          {t("optOut")}
        </a>
      </p>
    </footer>
  );
}
