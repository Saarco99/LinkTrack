import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Logo } from "@/components/brand/logo";
import { HearPress } from "@/components/notifications/hear-press";
import type { LegalPageSlug } from "@/server/domain/legal-pages";
import { parsePlainTextDoc, type DocBlock } from "@/server/domain/plain-text-doc";
import type { PublishedLegalPage } from "@/server/repositories/legal-pages";

/** A legal page as an admin published it. Its text is only ever rendered as text. */
export async function LegalPage({ slug, page }: { slug: LegalPageSlug; page: PublishedLegalPage }) {
  const [t, format] = await Promise.all([getTranslations("legalPages"), getFormatter()]);
  const blocks = parsePlainTextDoc(page.body);
  const ownTitle = blocks[0]?.kind === "h1" ? blocks[0].text : null;
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 p-6">
      <HearPress />
      <Link href="/" className="self-start">
        <Logo />
      </Link>
      <article className="flex min-w-0 flex-col gap-4 wrap-anywhere">
        <h1 className="font-pixel text-4xl">{ownTitle ?? t(`titles.${slug}`)}</h1>
        <p className="text-sm text-muted-foreground">
          {t("updated", {
            date: format.dateTime(page.publishedAt, { dateStyle: "long", timeZone: "UTC" }),
          })}
        </p>
        {(ownTitle === null ? blocks : blocks.slice(1)).map((block, index) => (
          <Block key={index} block={block} />
        ))}
      </article>
    </main>
  );
}

function Block({ block }: { block: DocBlock }) {
  switch (block.kind) {
    case "h1":
      return <h2 className="mt-4 font-pixel text-2xl">{block.text}</h2>;
    case "h2":
      return <h2 className="mt-2 text-lg font-semibold">{block.text}</h2>;
    case "p":
      return <p className="whitespace-pre-line text-muted-foreground">{block.text}</p>;
  }
}
