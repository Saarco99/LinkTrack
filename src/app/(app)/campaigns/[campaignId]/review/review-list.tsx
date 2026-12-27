"use client";

import { ChevronDown, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useUnsavedEdits } from "./unsaved-edits";

export interface ReviewRow {
  id: string;
  name: string;
  channel: string;
  /** The subject, or how the message starts on a channel without subjects. */
  summary: string | null;
  attention: boolean;
  badges: ReactNode;
  /** Shown while the row is closed too; null when all is well. */
  warnings: ReactNode;
  /** The whole message and what can be done with it. Put on the page when first opened. */
  body: ReactNode;
}

function subscribeToHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

/** One closed row per message. The Sent page links to a message as `#id`, which opens its row. */
export function ReviewList({ rows }: { rows: readonly ReviewRow[] }) {
  const t = useTranslations("campaigns.review.list");
  const hash = useSyncExternalStore(
    subscribeToHash,
    () => window.location.hash.slice(1),
    () => "",
  );
  const [choices, setChoices] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [onlyAttention, setOnlyAttention] = useState(false);
  const { ids: edited } = useUnsavedEdits();
  /** Edited when the filter was put on: they stay after a save, so nothing jumps away. */
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  const isOpen = (id: string) => choices.get(id) ?? id === hash;
  const attention = rows.filter((row) => row.attention).length;
  const filtered = onlyAttention && attention > 0;
  // A row that leaves the page loses what was typed in it, so edited ones stay.
  const shown = filtered
    ? rows.filter((row) => row.attention || edited.has(row.id) || kept.has(row.id))
    : rows;
  const allOpen = shown.length > 0 && shown.every((row) => isOpen(row.id));

  // Approving or saving removes the button that was pressed. The focus then
  // goes to the message's row instead of back to the top of the page.
  const list = useRef<HTMLOListElement>(null);
  const focused = useRef<{ element: Element; row: string } | null>(null);
  useEffect(() => {
    const last = focused.current;
    if (!last || last.element.isConnected || document.activeElement !== document.body) return;
    focused.current = null;
    list.current
      ?.querySelector<HTMLElement>(`[data-row="${CSS.escape(last.row)}"]`)
      ?.focus({ preventScroll: true });
  }, [rows]);

  // The page streams in after the browser looked for the message to scroll to.
  useEffect(() => {
    const linked = window.location.hash.slice(1);
    const row = linked
      ? list.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(linked)}"]`)
      : null;
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "start" });
  }, []);

  return (
    <section aria-labelledby="messages-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="messages-heading" className="font-pixel text-xl">
          {t("heading", { count: rows.length })}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          {attention > 0 ? (
            <Button
              type="button"
              variant="outline"
              aria-pressed={filtered}
              className={filtered ? "border-signal" : undefined}
              onClick={() => {
                setKept(edited);
                setOnlyAttention(!filtered);
              }}
            >
              <TriangleAlert aria-hidden className="text-signal" />
              {t("attention", { count: attention })}
            </Button>
          ) : null}
          {shown.length > 1 ? (
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                setChoices(
                  (previous) =>
                    new Map([...previous, ...shown.map((row) => [row.id, !allOpen] as const)]),
                )
              }
            >
              {t(allOpen ? "closeAll" : "openAll")}
            </Button>
          ) : null}
        </div>
      </div>
      <ol
        ref={list}
        className="divide-y divide-border pixel-box border"
        onFocusCapture={(event) => {
          const row = event.target.closest("[data-message]")?.getAttribute("data-message");
          focused.current = row ? { element: event.target, row } : null;
        }}
      >
        {shown.map((row) => (
          <li key={row.id} data-message={row.id}>
            <MessageRow
              row={row}
              open={isOpen(row.id)}
              onToggle={() =>
                setChoices((previous) => new Map(previous).set(row.id, !isOpen(row.id)))
              }
            />
          </li>
        ))}
      </ol>
    </section>
  );
}

function MessageRow({
  row,
  open,
  onToggle,
}: {
  row: ReviewRow;
  open: boolean;
  onToggle: () => void;
}) {
  // A closed row keeps what was typed in it; one that was never opened costs nothing.
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  const nameId = `name-${row.id}`;
  const bodyId = `body-${row.id}`;
  const warningsId = `warnings-${row.id}`;
  return (
    <article
      id={row.id}
      aria-labelledby={nameId}
      className={row.attention ? "border-s-4 border-signal" : undefined}
    >
      <h3>
        <button
          type="button"
          data-row={row.id}
          aria-expanded={open}
          aria-controls={bodyId}
          aria-describedby={row.warnings ? warningsId : undefined}
          onClick={onToggle}
          className="flex w-full scroll-mt-4 items-center gap-3 px-4 py-3 text-start hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset"
        >
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span id={nameId} className="min-w-0 font-medium break-words">
                {row.name}
                <span className="text-sm font-normal text-muted-foreground"> · {row.channel}</span>
              </span>
              <span className="ms-auto flex flex-wrap items-center gap-1">{row.badges}</span>
            </span>
            {row.summary ? (
              <span dir="auto" className="truncate text-sm text-muted-foreground">
                {row.summary}
              </span>
            ) : null}
          </span>
          <ChevronDown
            aria-hidden
            className={cn("size-4 shrink-0 text-muted-foreground", open && "rotate-180")}
          />
        </button>
      </h3>
      {row.warnings ? (
        <div id={warningsId} className="flex flex-col gap-1 px-4 pb-3">
          {row.warnings}
        </div>
      ) : null}
      <div
        id={bodyId}
        hidden={!open}
        className={cn("px-4 pt-2 pb-4", open && "flex flex-col gap-4")}
      >
        {opened ? row.body : null}
      </div>
    </article>
  );
}
