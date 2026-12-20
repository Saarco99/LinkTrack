import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { lookOf, lookStyle, type LookColors } from "@/server/domain/listening-look";

/**
 * Shows a part of the app in the artist's look, as recipients see it. For app
 * pages only: it uses a style attribute, which recipient pages do not allow
 * (they take the colours from `LookStyle`).
 */
export function LookPart({
  look,
  className,
  children,
}: {
  look: LookColors | null;
  className?: string;
  children: ReactNode;
}) {
  if (!look) return <div className={className}>{children}</div>;
  return (
    <div
      className={cn("look-scope bg-background text-foreground dot-grid", className)}
      style={lookStyle(lookOf(look).palette) as CSSProperties}
    >
      {children}
    </div>
  );
}
