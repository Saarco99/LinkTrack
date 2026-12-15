import type { ReactNode } from "react";

/** A pixel-art cassette, drawn on a 16×10 grid. */
function PixelCassette() {
  // Each string is one row; "o" is orange body, "t" purple label, "d" dark window, "." empty.
  const rows = [
    "oooooooooooooooo",
    "o..............o",
    "o.tttttttttttt.o",
    "o.tddddddddddt.o",
    "o.td.dd..dd.dt.o",
    "o.tddddddddddt.o",
    "o.tttttttttttt.o",
    "o...oooooooo...o",
    "o..o........o..o",
    "oooooooooooooooo",
  ];
  const fill = { o: "var(--primary)", t: "var(--signal)", d: "var(--secondary)" } as const;
  return (
    <svg viewBox="0 0 16 10" aria-hidden className="h-16 w-auto [shape-rendering:crispEdges]">
      {rows.flatMap((row, y) =>
        [...row].map((cell, x) =>
          cell === "." ? null : (
            <rect
              key={`${x}-${y}`}
              x={x}
              y={y}
              width="1"
              height="1"
              fill={fill[cell as keyof typeof fill]}
            />
          ),
        ),
      )}
    </svg>
  );
}

/** What a list shows before it has anything in it. */
export function EmptyState({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-4 border-2 border-dashed border-border px-6 py-12 text-center">
      <PixelCassette />
      <p className="max-w-sm text-muted-foreground">{children}</p>
      {action}
    </div>
  );
}
