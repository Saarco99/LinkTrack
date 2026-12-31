import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { turnOffEmailAction } from "./actions";
import { EmailOffForm } from "./email-off-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("pool.emailOff");
  // The address holds the key: keep it out of search engines and Referer headers.
  return {
    title: t("title"),
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

/** Opening it changes nothing: link scanners open every address in an email. */
export default async function PoolEmailPage({ params }: PageProps<"/pool-email/[key]">) {
  const { key } = await params;
  return <EmailOffForm action={turnOffEmailAction.bind(null, key)} />;
}
