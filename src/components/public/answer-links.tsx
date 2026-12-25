import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { connection } from "next/server";
import { Suspense } from "react";
import { ANSWER_PAGES, shownAnswerPages, type AnswerPageKey } from "@/server/services/answer-pages";

interface AnswerLinksProps {
  /** The page these links are on, which needs no link to itself. */
  current?: AnswerPageKey;
}

async function Links({ current }: AnswerLinksProps) {
  // Which pages exist is known only where the app runs, not in the build.
  await connection();
  const pages = (await shownAnswerPages()).filter((key) => key !== current);
  const t = await getTranslations("answers");
  return (
    <section aria-labelledby="answers-title" className="flex flex-col gap-5">
      <h2 id="answers-title" className="font-pixel text-3xl text-balance">
        {t(current ? "moreHeading" : "heading")}
      </h2>
      <ul className="grid gap-4 md:grid-cols-3">
        {pages.map((key) => (
          <li key={key} className="flex">
            <Link
              href={ANSWER_PAGES[key]}
              className="pop-hover pixel-box flex flex-1 flex-col gap-2 border bg-card p-5 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <span className="font-pixel text-lg text-balance text-primary">
                {t(`pages.${key}.title`)}
              </span>
              <span className="text-sm text-muted-foreground">{t(`pages.${key}.teaser`)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function AnswerLinks(props: AnswerLinksProps) {
  return (
    <Suspense fallback={null}>
      <Links {...props} />
    </Suspense>
  );
}
