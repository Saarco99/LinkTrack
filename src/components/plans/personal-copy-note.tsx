"use client";

import { useTranslations } from "next-intl";
import { buttonVariants } from "@/components/ui/button";
import { HOSTED_SITE_URL } from "@/lib/hosted-site";

/**
 * Takes the place of the upgrade note on a personal copy, which has no plans
 * (ADR 0005): the extra is available on the hosted site instead.
 */
export function PersonalCopyNote({
  titleId,
  heading: Heading = "h2",
  headingClassName,
}: {
  titleId: string;
  heading?: "h2" | "h3";
  headingClassName: string;
}) {
  const t = useTranslations("personalCopy");
  return (
    <>
      <Heading id={titleId} className={headingClassName}>
        {t("title")}
      </Heading>
      <p className="text-sm">{t("body")}</p>
      <a
        href={HOSTED_SITE_URL}
        className={buttonVariants({ variant: "outline", className: "self-start" })}
      >
        {t("link")}
      </a>
    </>
  );
}
