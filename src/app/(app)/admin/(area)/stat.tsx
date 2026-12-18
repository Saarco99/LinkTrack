import type { ReactNode } from "react";

/** One labelled number on the admin screens. */
export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 pixel-box border bg-card p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="font-pixel text-2xl tabular-nums">{value}</p>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
