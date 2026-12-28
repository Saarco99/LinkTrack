import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

/*
 * No hooks but useTranslations, and no server code: the look editor in the
 * settings shows these same parts in its preview.
 */

/** The page's one column. The preview in the settings is not a page, so it takes a `div`. */
export function ListenShell({
  as: Column = "main",
  children,
}: {
  as?: "main" | "div";
  children: ReactNode;
}) {
  return (
    // Names are written by people: one without a space must not widen the page.
    <Column className="mx-auto flex w-full max-w-2xl min-w-0 flex-1 flex-col gap-8 px-6 py-10 wrap-anywhere">
      {children}
    </Column>
  );
}

/**
 * The one answer for malformed, unknown, expired and revoked links, so they
 * cannot be told apart (CLAUDE.md §10). With `optOutHref` it offers the
 * opt-out, to all of them alike.
 */
export function LinkUnavailable({ optOutHref }: { optOutHref?: string }) {
  const t = useTranslations("listen.unavailable");
  const tNotice = useTranslations("listen.notice");
  return (
    <ListenShell>
      <div className="flex flex-col gap-3">
        <h1 className="font-pixel text-4xl">{t("title")}</h1>
        <p className="text-muted-foreground">{t("description")}</p>
        {optOutHref ? (
          <p className="text-xs text-muted-foreground">
            <a href={optOutHref} className="underline underline-offset-4 hover:text-foreground">
              {tNotice("optOut")}
            </a>
          </p>
        ) : null}
      </div>
    </ListenShell>
  );
}

/** One box of the page, under its own title. */
export function ListenSection({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4 pixel-box border bg-card p-5">
      <div className="flex flex-col gap-1">
        <h2 id={id} className="font-pixel text-xl">
          {title}
        </h2>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}

/** Who the page is for, and that the music is not out yet. */
export function ListenGreeting({
  firstName,
  isRelease,
  opening = null,
}: {
  firstName: string | null;
  isRelease: boolean;
  /** The artist's own line on a page version (domain/page-versions.ts). */
  opening?: string | null;
}) {
  const t = useTranslations("listen");
  const greeting = () => {
    if (isRelease) {
      return firstName ? t("release.greeting", { name: firstName }) : t("release.greetingNoName");
    }
    return firstName ? t("greeting", { name: firstName }) : t("greetingNoName");
  };
  return (
    <div className="flex flex-col gap-1">
      <p>{greeting()}</p>
      {opening ? <p dir="auto">{opening}</p> : null}
      <p className="text-sm text-muted-foreground">{t("privateNote")}</p>
    </div>
  );
}

/**
 * The first-party tracking notice (ADR-0002 §8, PROJECT_CONTEXT §7) and the
 * opt-out link. Plain anchors: nothing on these pages is prefetched.
 */
/** `basePath` is the page's own address, `/l/{token}` or `/c/{token}`. */
export function ListenFooter({
  basePath,
  outNow = false,
  optedOutOf = null,
}: {
  basePath: string;
  outNow?: boolean;
  /** The artist this person asked not to write to them. */
  optedOutOf?: { artist: string | null } | null;
}) {
  const t = useTranslations("listen.notice");
  return (
    <footer className="mt-auto flex flex-col gap-2 border-t border-border pt-6 text-xs text-muted-foreground pointer-coarse:gap-8">
      <p>
        {t(outNow ? "trackingOutNow" : "tracking")}{" "}
        <a
          href={`${basePath}/privacy`}
          className="tap-room underline underline-offset-4 hover:text-foreground"
        >
          {t("privacyLink")}
        </a>
      </p>
      {optedOutOf === null ? (
        <p>
          <a
            href={`${basePath}/opt-out`}
            className="tap-room underline underline-offset-4 hover:text-foreground"
          >
            {t("optOut")}
          </a>
        </p>
      ) : (
        <p className="text-sm text-foreground">
          {optedOutOf.artist === null
            ? t("optedOutNoName")
            : t("optedOut", { artist: optedOutOf.artist })}
        </p>
      )}
    </footer>
  );
}
