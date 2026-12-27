import Link from "next/link";
import type { ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";

/** Says at the top of a page that saving there needs a paid plan, and where to see the plans. */
export function NeedsPlanBox({
  id,
  title,
  link,
  children,
}: {
  id: string;
  title: string;
  link: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col items-start gap-3 pixel-box border bg-card p-5"
    >
      <h2 id={id} className="font-pixel text-xl">
        {title}
      </h2>
      <p className="max-w-prose text-sm">{children}</p>
      <Link href="/settings/plan" className={buttonVariants({ variant: "outline" })}>
        {link}
      </Link>
    </section>
  );
}
