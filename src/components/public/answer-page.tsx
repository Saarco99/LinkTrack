import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { PageTitle } from "@/components/page-title";
import { buttonVariants } from "@/components/ui/button";
import { messageList } from "@/lib/message-list";
import { publicMetadata } from "@/lib/public-metadata";
import { ANSWER_PAGES, type AnswerPageKey } from "@/server/services/answer-pages";
import { AnswerLinks } from "./answer-links";
import { PublicShell } from "./public-shell";

/** The parts of an answer, in reading order. The last one is about LinkTrack. */
const PARTS = ["first", "second", "third", "fourth", "linktrack"] as const;

export async function answerMetadata(page: AnswerPageKey): Promise<Metadata> {
  const t = await getTranslations(`answers.pages.${page}`);
  return publicMetadata({
    path: ANSWER_PAGES[page],
    title: t("title"),
    description: t("metaDescription"),
  });
}

/** One question, a short answer, and the longer one in parts. */
export async function AnswerPage({ page }: { page: AnswerPageKey }) {
  const t = await getTranslations(`answers.pages.${page}`);
  const shared = await getTranslations("answers");
  const site = await getTranslations("publicSite");
  return (
    <PublicShell current={null}>
      <article className="flex max-w-3xl flex-col gap-10">
        <div className="flex flex-col gap-5">
          <PageTitle tagline="answer">{t("title")}</PageTitle>
          <p className="pixel-box-lit bg-card p-5 text-lg">{t("short")}</p>
        </div>
        {PARTS.map((part) => (
          <section
            key={part}
            aria-labelledby={`${part}-title`}
            className={
              part === "linktrack"
                ? "pixel-box flex flex-col gap-3 border bg-card p-5"
                : "flex flex-col gap-3"
            }
          >
            <h2 id={`${part}-title`} className="font-pixel text-2xl text-balance">
              {t(`parts.${part}.heading`)}
            </h2>
            <ul className="flex flex-col gap-3 text-muted-foreground">
              {messageList(t.raw(`parts.${part}.points`)).map((point, index) => (
                <li key={index} className="flex gap-2">
                  <span aria-hidden className="text-primary">
                    ▸
                  </span>
                  <span className="min-w-0">{point}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <div className="flex flex-wrap gap-3">
          <Link href="/sign-up/artist" className={buttonVariants({ size: "lg" })}>
            {site("signUp")}
          </Link>
          <Link href="/features" className={buttonVariants({ variant: "secondary", size: "lg" })}>
            {shared("features")}
          </Link>
        </div>
      </article>
      <AnswerLinks current={page} />
    </PublicShell>
  );
}
