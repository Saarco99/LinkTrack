import type { ReactNode } from "react";
import { PixelEqualizer } from "./equalizer";

/** Stands in for a page part that is on its way. A fast answer never shows it. */
export function PageLoading({ children }: { children: ReactNode }) {
  return (
    <p className="animate-late flex items-center gap-3 py-2 text-muted-foreground">
      <PixelEqualizer className="h-5" />
      {children}
    </p>
  );
}
