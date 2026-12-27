import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { colorSchemeOf, lookOf, lookStyle, type LookColors } from "@/server/domain/listening-look";
import {
  backdropLookOf,
  headingFontValue,
  type HeadingFont,
} from "@/server/domain/listening-style";

/** Studio underneath, whatever the app's own theme: what recipients see without a look. */
const SCOPE = "studio-scope look-scope bg-background text-foreground dot-grid";

/**
 * Shows a part of the app in the artist's look, as recipients see it. For app
 * pages only: it uses a style attribute, which recipient pages do not allow
 * (they take the colours from `LookStyle`). `style` adds the heading font and,
 * with a picture behind the part, the shades and the tint for it.
 */
export function LookPart({
  look,
  style,
  className,
  children,
}: {
  look: LookColors | null;
  style?: { font: HeadingFont; backdrop: boolean };
  className?: string;
  children: ReactNode;
}) {
  if (!look) return <div className={cn(SCOPE, className)}>{children}</div>;
  const { palette, tint } = style?.backdrop
    ? backdropLookOf(look)
    : { palette: lookOf(look).palette, tint: null };
  const variables: Record<string, string> = { ...lookStyle(palette) };
  if (style && style.font !== "pixel") variables["--heading-font"] = headingFontValue(style.font);
  if (tint !== null) variables["--backdrop-tint"] = String(tint);
  return (
    <div
      className={cn(SCOPE, className)}
      style={{ ...variables, colorScheme: colorSchemeOf(palette) } as CSSProperties}
    >
      {children}
    </div>
  );
}
