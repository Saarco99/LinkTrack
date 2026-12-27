import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import type messages from "@/i18n/messages/en.json";
import { cn } from "@/lib/utils";

export type Tagline = keyof (typeof messages)["taglines"];

const SIZES = { sm: "text-2xl", md: "text-4xl", lg: "text-4xl sm:text-5xl" } as const;

/** A page's pixel title with a neon green tagline under it. */
export function PageTitle({
  children,
  tagline,
  size = "md",
  focusable = false,
}: {
  children: ReactNode;
  tagline: Tagline;
  size?: keyof typeof SIZES;
  /** For a title that takes the focus when it replaces what somebody was using. */
  focusable?: boolean;
}) {
  const t = useTranslations("taglines");
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <h1
        tabIndex={focusable ? -1 : undefined}
        className={cn("font-pixel text-balance", focusable && "outline-none", SIZES[size])}
      >
        {children}
      </h1>
      <p className="neon-text font-pixel text-base text-success sm:text-lg">
        {t(tagline)}
        <span aria-hidden className="animate-cursor">
          _
        </span>
      </p>
    </div>
  );
}
