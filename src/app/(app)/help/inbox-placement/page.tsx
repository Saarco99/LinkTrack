import { PageTitle } from "@/components/page-title";
import { getTranslations } from "next-intl/server";

export default async function InboxPlacementHelpPage() {
  const t = await getTranslations("help.inboxPlacement");
  return (
    <>
      <PageTitle tagline="inboxPlacement">{t("title")}</PageTitle>
      <p className="max-w-3xl text-muted-foreground">{t("intro")}</p>
      <div className="grid gap-4">
        {(
          [
            ["promotionsHeading", "promotions"],
            ["alreadyHeading", "already"],
            ["checklistHeading", "checklist"],
            ["dnsHeading", "dns"],
          ] as const
        ).map(([heading, copy]) => (
          <section key={heading} className="pixel-box flex flex-col gap-2 border p-4">
            <h2 className="font-pixel text-lg text-signal">{t(heading)}</h2>
            <p className="max-w-3xl text-sm text-muted-foreground">{t(copy)}</p>
          </section>
        ))}
      </div>
      <p className="max-w-3xl text-sm text-muted-foreground">{t("lastWord")}</p>
    </>
  );
}
