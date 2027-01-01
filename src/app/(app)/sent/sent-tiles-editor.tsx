"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { PixelIcon } from "@/components/pixel/icons";
import { Button } from "@/components/ui/button";
import {
  DEFAULT_SENT_TILES,
  sentTilesEditorOrder,
  type SentTileKey,
} from "@/server/domain/sent-tiles";
import { saveSentTilesAction, type SentTilesState } from "./actions";

const idleState: SentTilesState = { status: "idle" };

/**
 * Checkboxes choose the squares and the arrow buttons order them, so the list
 * works with a keyboard and on a phone without drag and drop.
 */
export function SentTilesEditor({ selected }: { selected: readonly SentTileKey[] }) {
  const t = useTranslations("sent.tiles");
  const idPrefix = useId();
  const [items, setItems] = useState(() => sentTilesEditorOrder(selected));
  const [announcement, setAnnouncement] = useState("");
  const [state, saveAction, saving, notReached] = useServerAction(saveSentTilesAction, idleState);

  function move(index: number, delta: -1 | 1) {
    const target = index + delta;
    const item = items[index];
    if (!item || target < 0 || target >= items.length) return;
    const next = [...items];
    next.splice(index, 1);
    next.splice(target, 0, item);
    setItems(next);
    setAnnouncement(t("editor.moved", { name: t(`labels.${item.key}`), position: target + 1 }));
  }

  function toggle(key: SentTileKey) {
    setItems((current) =>
      current.map((item) => (item.key === key ? { ...item, shown: !item.shown } : item)),
    );
  }

  return (
    <details className="pixel-box border bg-card">
      <summary className="cursor-pointer px-4 py-3 font-pixel text-sm hover:text-primary focus-visible:outline-2 focus-visible:outline-ring">
        {t("editor.open")}
      </summary>
      <form action={saveAction} className="flex flex-col gap-4 border-t border-border p-4">
        <p className="text-sm text-muted-foreground">{t("editor.intro")}</p>
        <ol className="flex flex-col" aria-label={t("editor.listLabel")}>
          {items.map((item, index) => {
            const name = t(`labels.${item.key}`);
            const inputId = `${idPrefix}-${item.key}`;
            const atTop = index === 0;
            const atBottom = index === items.length - 1;
            return (
              <li
                key={item.key}
                className="flex items-center gap-3 border-b border-border py-2 last:border-b-0"
              >
                <input
                  id={inputId}
                  type="checkbox"
                  checked={item.shown}
                  onChange={() => toggle(item.key)}
                  aria-describedby={`${inputId}-hint`}
                  className="size-5 shrink-0 accent-primary"
                />
                <div className="min-w-0 flex-1 text-sm">
                  <label htmlFor={inputId} className="font-medium">
                    {name}
                  </label>
                  <p id={`${inputId}-hint`} className="text-xs text-muted-foreground">
                    {t(`hints.${item.key}`)}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1">
                  {/* aria-disabled keeps focus on the button when it reaches an end. */}
                  <Button
                    type="button"
                    size="icon-lg"
                    variant="outline"
                    aria-label={t("editor.moveUp", { name })}
                    aria-disabled={atTop}
                    className="aria-disabled:opacity-40"
                    onClick={() => move(index, -1)}
                  >
                    <PixelIcon name="up" />
                  </Button>
                  <Button
                    type="button"
                    size="icon-lg"
                    variant="outline"
                    aria-label={t("editor.moveDown", { name })}
                    aria-disabled={atBottom}
                    className="aria-disabled:opacity-40"
                    onClick={() => move(index, 1)}
                  >
                    <PixelIcon name="down" />
                  </Button>
                </div>
              </li>
            );
          })}
        </ol>
        {items
          .filter((item) => item.shown)
          .map((item) => (
            <input key={item.key} type="hidden" name="tiles" value={item.key} />
          ))}
        <p className="sr-only" aria-live="polite">
          {announcement}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" pending={saving}>
            {t("editor.save")}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setItems(sentTilesEditorOrder(DEFAULT_SENT_TILES));
              setAnnouncement(t("editor.resetDone"));
            }}
          >
            {t("editor.reset")}
          </Button>
          <p role="status" className="text-sm text-muted-foreground">
            {state.status === "saved" && !saving && !notReached ? t("editor.saved") : null}
          </p>
        </div>
        {state.status === "error" ? (
          <p role="alert" className="text-sm text-destructive">
            {t("editor.error")}
          </p>
        ) : null}
      </form>
    </details>
  );
}
