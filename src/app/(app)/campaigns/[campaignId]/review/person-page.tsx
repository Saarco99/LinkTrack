"use client";

import { askServer } from "@/components/press-notice";
import { Dialog } from "@base-ui/react/dialog";
import { useTranslations } from "next-intl";
import { createContext, use, useId, useState, useTransition, type ReactNode } from "react";
import type { AboutArtist } from "@/components/listen/artist-about";
import type { HeadingTrack } from "@/components/listen/listen-heading";
import { Button } from "@/components/ui/button";
import type { ContactRole } from "@/server/domain/contacts/contact-options";
import { LINKTRACK_LOOK, shownLogoOf, type SavedLook } from "@/server/domain/listening-look";
import { artistBackdropPath, DEFAULT_STYLE } from "@/server/domain/listening-style";
import {
  shownPageOf,
  versionForPerson,
  versionForRole,
  type PageChoice,
  type PageVersion,
} from "@/server/domain/page-versions";
import type { PageWords } from "@/server/domain/page-words";
import { LookPreview } from "../../../settings/look/look-preview";
import { dialogClass } from "../../step-guard";

/** What every row of the review step needs to show somebody's page: sent once, not per row. */
export interface CampaignPages {
  versions: readonly PageVersion[];
  normalWords: PageWords;
  look: SavedLook | null;
  artist: { name: string; pictureId: string | null };
  about: AboutArtist;
  track: HeadingTrack;
  /** The best moment of the track, as "2:15"; null without one. */
  highlight: string | null;
}

const PagesContext = createContext<CampaignPages | null>(null);

/** `pages` null: the plan or the campaign has no page versions, so there is nothing to pick. */
export function CampaignPagesProvider({
  pages,
  children,
}: {
  pages: CampaignPages | null;
  children: ReactNode;
}) {
  return <PagesContext value={pages}>{children}</PagesContext>;
}

const keyOf = (choice: PageChoice) => (choice.kind === "version" ? choice.id : choice.kind);
const choiceOf = (key: string): PageChoice =>
  key === "role" || key === "normal" ? { kind: key } : { kind: "version", id: key };

/** Which listening page one person gets, a look at it, and another one for them. */
export function PersonPage({
  name,
  firstName,
  role,
  choice,
  action,
}: {
  name: string;
  /** As the page greets them; null without one. */
  firstName: string | null;
  role: ContactRole | null;
  choice: PageChoice;
  action: (choice: PageChoice) => Promise<{ ok: boolean }>;
}) {
  const t = useTranslations("campaigns.review.page");
  const pages = use(PagesContext);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState(keyOf(choice));
  const [failed, setFailed] = useState(false);
  const [pending, startTransition] = useTransition();
  if (!pages) return null;

  const { versions, look } = pages;
  const nameOf = (version: PageVersion | null) => version?.name ?? t("normal");
  const byRole = versionForRole(versions, role);
  const shown = shownPageOf(
    pages.normalWords,
    versionForPerson(versions, { role, choice: choiceOf(picked) }),
  );
  const style = look?.style ?? DEFAULT_STYLE;
  const options = [
    { key: "role", label: t("byRole", { page: nameOf(byRole) }) },
    ...versions.map((version) => ({ key: version.id, label: version.name })),
    { key: "normal", label: t("normal") },
  ];

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <p className="min-w-0 wrap-anywhere text-muted-foreground">
        {t(choice.kind === "role" ? "now" : "nowPicked", {
          page: nameOf(versionForPerson(versions, { role, choice })),
        })}
      </p>
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-haspopup="dialog"
        aria-label={t("openNamed", { name })}
        onClick={() => {
          setPicked(keyOf(choice));
          setFailed(false);
          setOpen(true);
        }}
      >
        {t("open")}
      </Button>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/70" />
          <Dialog.Popup className={dialogClass}>
            <Dialog.Title className="font-pixel text-xl wrap-anywhere">
              {t("title", { name })}
            </Dialog.Title>
            <Dialog.Description className="text-sm text-muted-foreground">
              {t("text")}
            </Dialog.Description>
            <fieldset disabled={pending} className="flex flex-col">
              <legend className="sr-only">{t("choose")}</legend>
              {options.map((option) => (
                <label
                  key={option.key}
                  className="flex min-h-11 cursor-pointer items-center gap-3 text-sm wrap-anywhere"
                >
                  <input
                    type="radio"
                    name={`${id}-page`}
                    checked={picked === option.key}
                    onChange={() => setPicked(option.key)}
                    className="size-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-ring"
                  />
                  {option.label}
                </label>
              ))}
            </fieldset>
            {failed ? (
              <p role="alert" className="text-sm text-destructive">
                {t("error")}
              </p>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2">
              <Dialog.Close render={<Button type="button" variant="outline" />}>
                {t("cancel")}
              </Dialog.Close>
              <Button
                type="button"
                pending={pending}
                disabled={picked === keyOf(choice)}
                onClick={() =>
                  startTransition(async () => {
                    const result = await askServer(() => action(choiceOf(picked)));
                    if (!result.reached) return setFailed(false);
                    setFailed(!result.answer.ok);
                    if (result.answer.ok) setOpen(false);
                  })
                }
              >
                {t("save")}
              </Button>
            </div>
            <LookPreview
              look={look ?? LINKTRACK_LOOK}
              logo={shownLogoOf(look)}
              artist={pages.artist}
              recipient={firstName}
              track={pages.track}
              label={t("preview", { name })}
              extras={{
                font: style.font,
                backdrop: style.backdrop.kind,
                pictureSrc:
                  style.backdrop.kind === "picture"
                    ? artistBackdropPath(style.backdrop.picture.id)
                    : null,
                ...shown,
                about: pages.about,
                highlight: pages.highlight,
              }}
            />
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
