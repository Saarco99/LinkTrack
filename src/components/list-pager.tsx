import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button, buttonVariants } from "@/components/ui/button";
import type { PageWindow } from "@/lib/pages";

type Go =
  // Pages the server renders, each with its own address.
  | { hrefFor: (page: number) => string; onPage?: undefined }
  // Pages inside a form, where a new address would lose what was picked.
  | { onPage: (page: number) => void; hrefFor?: undefined };

/** "21–40 of 43" with Previous and Next; nothing when everything fits on one page. */
export function ListPager({ window, hrefFor, onPage }: { window: PageWindow } & Go) {
  const t = useTranslations("common.pages");
  if (window.pageCount <= 1) return null;

  const step = (label: string, page: number) => {
    const exists = page >= 1 && page <= window.pageCount;
    if (hrefFor && exists) {
      return (
        <Link href={hrefFor(page)} className={buttonVariants({ variant: "outline", size: "sm" })}>
          {label}
        </Link>
      );
    }
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!exists}
        onClick={onPage ? () => onPage(page) : undefined}
      >
        {label}
      </Button>
    );
  };

  return (
    <nav aria-label={t("label")} className="flex flex-wrap items-center justify-between gap-3">
      <span className="text-sm text-muted-foreground" aria-live="polite">
        {t("range", { from: window.from, to: window.to, total: window.total })}
      </span>
      <div className="flex gap-2">
        {step(t("previous"), window.page - 1)}
        {step(t("next"), window.page + 1)}
      </div>
    </nav>
  );
}
