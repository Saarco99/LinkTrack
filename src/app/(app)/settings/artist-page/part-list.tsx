"use client";

import { ChevronDown, GripVertical } from "lucide-react";
import { useTranslations } from "next-intl";
import { Fragment, useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { PixelIcon, type PixelIconName } from "@/components/pixel/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { PART_KINDS, partLimits, type PartKind } from "@/server/domain/artist-page/parts";

const KIND_ICONS: Record<PartKind, PixelIconName> = {
  link: "send",
  release: "disc",
  shows: "clock",
  text: "bars",
  booking: "mail",
  listen: "headphones",
};

/** A part as one line of the list. */
export interface ListedPart {
  id: string;
  isOn: boolean;
  /** What it is called, for people who see the list and for those who hear it. */
  name: string;
  /** What kind it is, and why it is not on the page today. */
  about: string;
  hasErrors: boolean;
}

/**
 * The parts of the page, top to bottom. A part is dragged by its handle, or
 * moved with the buttons in its form, which work with a keyboard and a thumb.
 */
export function PartList({
  parts,
  openId,
  children,
  deleted,
  onOpen,
  onSwitch,
  onMove,
  onDelete,
  onUndo,
}: {
  parts: ListedPart[];
  openId: string | null;
  /** The fields of the part that is open. */
  children: ReactNode;
  /** The last part that was deleted, and the place it had. */
  deleted: { name: string; index: number } | null;
  onOpen: (id: string | null) => void;
  onSwitch: (id: string, isOn: boolean) => void;
  onMove: (from: number, to: number) => void;
  onDelete: (id: string) => void;
  onUndo: () => void;
}) {
  const t = useTranslations("artistPage.parts");
  const list = useRef<HTMLUListElement>(null);
  const undo = useRef<HTMLButtonElement>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  // A moved row leaves the page for a moment, and the focus with it.
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    if (refocus.current === null) return;
    list.current?.querySelector<HTMLElement>(`[data-focus="${refocus.current}"]`)?.focus();
    refocus.current = null;
  }, [parts]);
  const justDeleted = deleted !== null;
  useEffect(() => {
    if (justDeleted) undo.current?.focus();
  }, [justDeleted]);

  const move = (from: number, to: number) => {
    const part = parts[from];
    if (!part || to < 0 || to >= parts.length || from === to) return;
    onMove(from, to);
    setAnnouncement(t("moved", { name: part.name, position: to + 1, count: parts.length }));
  };
  /** The dragged row takes the place of the row under the pointer. */
  const dragOver = (event: PointerEvent, id: string) => {
    if (dragging !== id) return;
    const rows = [...(list.current?.querySelectorAll("[data-part]") ?? [])];
    const to = rows.findIndex((row) => {
      const box = row.getBoundingClientRect();
      return event.clientY >= box.top && event.clientY < box.bottom;
    });
    if (to !== -1) {
      move(
        parts.findIndex((part) => part.id === id),
        to,
      );
    }
  };

  const undoRow = deleted ? (
    <li className="flex flex-wrap items-center justify-between gap-2 pixel-box border border-dashed px-3 py-2">
      <span className="min-w-0 text-sm break-words">{t("deleted", { name: deleted.name })}</span>
      <Button ref={undo} type="button" variant="outline" onClick={onUndo}>
        {t("undo")}
      </Button>
    </li>
  ) : null;

  return (
    <>
      <ul ref={list} aria-label={t("heading")} className="flex flex-col gap-2 empty:hidden">
        {parts.map((part, index) => {
          const isOpen = openId === part.id;
          const isLast = index === parts.length - 1;
          return (
            <Fragment key={part.id}>
              {deleted?.index === index ? undoRow : null}
              <li
                data-part
                className={cn(
                  "pixel-box border bg-card",
                  dragging === part.id && "border-signal",
                  part.hasErrors && "border-destructive",
                )}
              >
                <div className="flex min-h-14 items-center gap-1 px-1 sm:gap-2 sm:px-2">
                  <span
                    aria-hidden
                    title={t("drag")}
                    className="grid h-11 w-7 shrink-0 cursor-grab touch-none place-items-center text-muted-foreground select-none active:cursor-grabbing"
                    onPointerDown={(event) => {
                      event.preventDefault();
                      event.currentTarget.setPointerCapture(event.pointerId);
                      // Rows of one height: an open one would jump under the pointer.
                      onOpen(null);
                      setDragging(part.id);
                    }}
                    onPointerMove={(event) => dragOver(event, part.id)}
                    onPointerUp={() => setDragging(null)}
                    onPointerCancel={() => setDragging(null)}
                  >
                    <GripVertical className="size-5" />
                  </span>
                  <button
                    type="button"
                    data-focus={`open:${part.id}`}
                    aria-expanded={isOpen}
                    aria-controls={isOpen ? "part-fields" : undefined}
                    onClick={() => onOpen(isOpen ? null : part.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 py-2 text-start outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    <span className={cn("min-w-0 flex-1", part.isOn || "opacity-60")}>
                      <bdi className="block truncate font-medium">{part.name}</bdi>
                      <span className="block text-sm text-muted-foreground empty:hidden">
                        {part.about}
                      </span>
                    </span>
                    <ChevronDown
                      aria-hidden
                      className={cn(
                        "size-5 shrink-0 text-muted-foreground",
                        isOpen && "rotate-180",
                      )}
                    />
                  </button>
                  <label className="grid size-11 w-14 shrink-0 cursor-pointer place-items-center">
                    <input
                      type="checkbox"
                      role="switch"
                      checked={part.isOn}
                      aria-label={t("show", { name: part.name })}
                      onChange={(event) => onSwitch(part.id, event.currentTarget.checked)}
                      className="peer sr-only"
                    />
                    <span
                      aria-hidden
                      className="relative h-6 w-11 border bg-muted peer-checked:bg-success peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50 before:absolute before:inset-y-0.5 before:start-0.5 before:w-4.5 before:bg-muted-foreground before:transition-[inset-inline-start] peer-checked:before:start-5.5 peer-checked:before:bg-background motion-reduce:before:transition-none"
                    />
                  </label>
                </div>
                {isOpen ? (
                  <div
                    id="part-fields"
                    role="group"
                    aria-label={part.name}
                    className="flex flex-col gap-4 border-t border-border p-4"
                  >
                    {children}
                    <div className="flex flex-wrap gap-2 border-t border-border pt-4">
                      {(["up", "down"] as const).map((way) => {
                        const atEnd = way === "up" ? index === 0 : isLast;
                        return (
                          // aria-disabled keeps the focus on the button when the part reaches an end.
                          <Button
                            key={way}
                            type="button"
                            variant="outline"
                            data-focus={`${way}:${part.id}`}
                            aria-disabled={atEnd}
                            className="aria-disabled:opacity-40"
                            onClick={() => {
                              refocus.current = `${way}:${part.id}`;
                              move(index, way === "up" ? index - 1 : index + 1);
                            }}
                          >
                            <PixelIcon name={way} />
                            {t(way)}
                          </Button>
                        );
                      })}
                      <Button type="button" variant="ghost" onClick={() => onDelete(part.id)}>
                        <PixelIcon name="close" />
                        {t("delete")}
                      </Button>
                    </div>
                  </div>
                ) : null}
              </li>
            </Fragment>
          );
        })}
        {deleted && deleted.index >= parts.length ? undoRow : null}
      </ul>
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </>
  );
}

/** "Add to your page", and the kinds of parts once it is pressed. */
export function AddPart({
  count,
  hides,
  onAdd,
}: {
  count: number;
  /** The kinds that are not offered now. */
  hides: PartKind[];
  onAdd: (kind: PartKind) => void;
}) {
  const t = useTranslations("artistPage.parts");
  const kinds = useTranslations("artistPage.kinds");
  const [isOpen, setIsOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const close = () => {
    flushSync(() => setIsOpen(false));
    opener.current?.focus();
  };
  useEffect(() => {
    if (!isOpen) return;
    menu.current?.querySelector("button")?.focus({ preventScroll: true });
    // All the choices, clear of the bar at the bottom.
    menu.current?.scrollIntoView({ block: "center" });
  }, [isOpen]);
  if (count >= partLimits.parts) {
    return <p className="text-sm text-muted-foreground">{t("full", { max: partLimits.parts })}</p>;
  }
  if (!isOpen) {
    return (
      <Button
        ref={opener}
        type="button"
        variant="secondary"
        size="lg"
        onClick={() => setIsOpen(true)}
      >
        <PixelIcon name="plus" />
        {t("add")}
      </Button>
    );
  }
  return (
    <div
      ref={menu}
      role="group"
      aria-label={t("add")}
      className="grid w-full gap-2 sm:grid-cols-2"
      onKeyDown={(event) => {
        if (event.key === "Escape") close();
      }}
    >
      {PART_KINDS.filter((kind) => !hides.includes(kind)).map((kind) => (
        <button
          key={kind}
          type="button"
          onClick={() => {
            setIsOpen(false);
            onAdd(kind);
          }}
          className="flex min-h-11 items-start gap-3 pixel-box border bg-card p-3 text-start outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <PixelIcon name={KIND_ICONS[kind]} className="mt-1 shrink-0 text-primary" />
          <span className="flex flex-col">
            <span className="font-pixel text-sm">{kinds(`${kind}.name`)}</span>
            <span className="text-sm text-muted-foreground">{kinds(`${kind}.hint`)}</span>
          </span>
        </button>
      ))}
      <Button type="button" variant="ghost" className="justify-self-start" onClick={close}>
        {t("cancel")}
      </Button>
    </div>
  );
}
