import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { connection } from "next/server";
import { PixelIcon, type PixelIconName } from "@/components/pixel/icons";
import { env } from "@/lib/env";
import { messageList } from "@/lib/message-list";
import { cn } from "@/lib/utils";
import { marksAreOn } from "@/server/services/marked-downloads";
import { plansEnabled } from "@/server/services/plans";
import { soundCloudEnabled } from "@/server/services/soundcloud-connect";
import { Steps } from "./email-setup-help";
import { PHONE_PICTURES, PICTURES } from "./pictures";

/** The order a new artist goes through LinkTrack, first sign-up to first reply. */
const SECTIONS = [
  "account",
  "phone",
  "sampleData",
  "profile",
  "look",
  "email",
  "tracks",
  "releases",
  "contacts",
  "campaign",
  "message",
  "templates",
  "review",
  "later",
  "sending",
  "byHand",
  "copy",
  "results",
  "heatMap",
  "support",
  "releaseDay",
  "replies",
  "sentToYou",
  "soundcloud",
  "leaks",
  "optOuts",
  "emailSettings",
  "plan",
] as const;

/** The main path, drawn as a strip of steps at the top. Each links to its part. */
const OVERVIEW = [
  ["tracks", "disc"],
  ["contacts", "users"],
  ["campaign", "mail"],
  ["review", "check"],
  ["sending", "send"],
  ["results", "headphones"],
] as const satisfies readonly (readonly [(typeof SECTIONS)[number], PixelIconName])[];

const INBOX_PARTS = [
  ["promotionsHeading", "promotions"],
  ["alreadyHeading", "already"],
  ["checklistHeading", "checklist"],
  ["dnsHeading", "dns"],
] as const;

const INBOX_ID = "inbox-placement";
const CONTENTS_ID = "contents";

function anchor(section: (typeof SECTIONS)[number]): string {
  return section.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/**
 * The user manual. One copy, shown signed out at /guide and inside the app at
 * /help, so the two never drift apart. The last part reuses the inbox
 * placement help that the email settings link to. The parts about the
 * leak finder, Connect SoundCloud, "Sent to you" and the Plan page are there only on servers
 * that have them.
 */
export async function GuideContent({
  emailHelpHref,
}: {
  /** The page about connecting an email account, signed out or inside the app. */
  emailHelpHref: "/guide/email" | "/help/email";
}) {
  const t = await getTranslations("guide");
  const inbox = await getTranslations("help.inboxPlacement");
  await connection();
  const marks = await marksAreOn();
  const plans = plansEnabled();
  const soundcloud = soundCloudEnabled();
  const sentToYou = env().SENT_TO_YOU === "open";
  const sections = SECTIONS.filter(
    (section) =>
      (section !== "leaks" || marks) &&
      (section !== "plan" || plans) &&
      (section !== "soundcloud" || soundcloud) &&
      (section !== "sentToYou" || sentToYou),
  );
  const contents = [
    ...sections.map((section) => ({ id: anchor(section), title: t(`sections.${section}.title`) })),
    { id: INBOX_ID, title: inbox("title") },
  ];

  return (
    <div className="flex flex-col gap-10">
      <nav aria-labelledby="overview-title" className="flex flex-col gap-4">
        <h2 id="overview-title" className="font-pixel text-2xl text-balance">
          {t("overview.heading")}
        </h2>
        <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {OVERVIEW.map(([section, icon], index) => (
            <li key={section} className="flex">
              <a
                href={`#${anchor(section)}`}
                className="group flex flex-1 flex-col gap-2 pixel-box border bg-card p-3 transition-colors hover:border-primary focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                <span aria-hidden className="flex items-center justify-between">
                  <span className="grid size-9 place-items-center bg-secondary text-signal group-hover:text-primary">
                    <PixelIcon name={icon} className="size-5" />
                  </span>
                  <span className="font-pixel text-2xl text-primary">{index + 1}</span>
                </span>
                <span className="font-pixel text-lg leading-tight text-balance">
                  <span className="sr-only">{index + 1}. </span>
                  {t(`overview.steps.${section}.title`)}
                </span>
                <span className="text-sm text-muted-foreground">
                  {t(`overview.steps.${section}.line`)}
                </span>
              </a>
            </li>
          ))}
        </ol>
      </nav>

      <nav
        id={CONTENTS_ID}
        aria-label={t("tocLabel")}
        className="scroll-mt-6 pixel-box flex flex-col gap-3 border p-5"
      >
        <h2 className="font-pixel text-lg text-signal">{t("tocLabel")}</h2>
        <ol className="grid gap-x-8 gap-y-1.5 text-sm pointer-coarse:gap-y-0 sm:grid-cols-2">
          {contents.map((item, index) => (
            <li key={item.id} className="flex items-baseline gap-2">
              <span className="w-6 shrink-0 font-pixel text-muted-foreground tabular-nums">
                {index + 1}.
              </span>
              <a
                href={`#${item.id}`}
                className="text-foreground pointer-coarse:flex-1 pointer-coarse:py-3 underline-offset-4 hover:text-primary hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                {item.title}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      {sections.map((section, index) => {
        const id = anchor(section);
        const picture = PICTURES[section];
        const part = t(`sections.${section}.title`);
        return (
          <section
            key={section}
            id={id}
            aria-labelledby={`${id}-title`}
            className="flex scroll-mt-6 flex-col gap-4 border-t border-border pt-8"
          >
            <h2 id={`${id}-title`} className="font-pixel text-2xl text-balance">
              <span className="text-primary">{index + 1}.</span> {part}
            </h2>
            <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:grid-rows-[auto_1fr] lg:gap-x-8">
              <div className="flex min-w-0 flex-col gap-4">
                <Steps
                  label={t("stepsLabel", { part })}
                  items={messageList(t.raw(`sections.${section}.do`))}
                />
                {section === "email" ? (
                  <Link
                    href={emailHelpHref}
                    className="self-start text-primary underline underline-offset-4 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                  >
                    {t("emailHelp")}
                  </Link>
                ) : null}
              </div>
              <figure
                className={cn(
                  "w-fit max-w-full min-w-0 overflow-hidden pixel-box border bg-card lg:row-span-2",
                  PHONE_PICTURES.has(section) && "max-w-sm justify-self-center",
                )}
              >
                {/* Small on a phone: a tap opens it at full size, without JavaScript. */}
                <a
                  href={picture.src}
                  className="block focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  {/* Already sized and compressed; next/image would only add a second copy. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={picture.src}
                    width={picture.width}
                    height={picture.height}
                    alt={t(`sections.${section}.alt`)}
                    loading="lazy"
                    decoding="async"
                    className="block h-auto max-w-full"
                  />
                </a>
              </figure>
              <details className="group min-w-0 self-start">
                <summary className="inline-flex cursor-pointer list-none items-center gap-2 pixel-box border px-3 py-1.5 text-sm pointer-coarse:min-h-11 hover:border-primary focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none [&::-webkit-details-marker]:hidden">
                  <PixelIcon name="down" className="size-3 group-open:rotate-180" />
                  {t("more")}
                  <span className="sr-only"> {t("moreAbout", { part })}</span>
                </summary>
                <div className="flex flex-col gap-3 pt-4 text-sm">
                  <p className="text-muted-foreground">{t(`sections.${section}.intro`)}</p>
                  <Steps
                    label={t("moreLabel", { part })}
                    items={messageList(t.raw(`sections.${section}.steps`))}
                  />
                </div>
              </details>
            </div>
            <a
              href={`#${CONTENTS_ID}`}
              className="tap-room self-start text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              {t("backToContents")}
            </a>
          </section>
        );
      })}

      <section
        id={INBOX_ID}
        aria-labelledby={`${INBOX_ID}-title`}
        className="flex scroll-mt-6 flex-col gap-4"
      >
        <h2 id={`${INBOX_ID}-title`} className="font-pixel text-2xl text-balance">
          <span className="text-primary">{contents.length}.</span> {inbox("title")}
        </h2>
        <p className="max-w-3xl text-muted-foreground">{inbox("intro")}</p>
        <div className="grid gap-4">
          {INBOX_PARTS.map(([heading, copy]) => (
            <div key={heading} className="pixel-box flex flex-col gap-2 border p-4">
              <h3 className="font-pixel text-lg text-signal">{inbox(heading)}</h3>
              <p className="max-w-3xl text-sm text-muted-foreground">{inbox(copy)}</p>
            </div>
          ))}
        </div>
        <p className="max-w-3xl text-sm text-muted-foreground">{inbox("lastWord")}</p>
      </section>
    </div>
  );
}
