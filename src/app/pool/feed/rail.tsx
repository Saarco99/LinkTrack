"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { PixelIcon, type PixelIconName } from "@/components/pixel/icons";
import { cn } from "@/lib/utils";
import type { FeedTrack } from "@/server/services/pool-feed";
import type { ReactionState } from "../actions";
import styles from "./feed.module.css";

const ACTION = cn(
  styles.action,
  "font-pixel text-xs @3xl/feed:border @3xl/feed:border-foreground/20 @3xl/feed:bg-background/80 @3xl/feed:text-sm",
);
const PRESS =
  "hover:text-primary-ink focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none";

function Inside({
  icon,
  count,
  children,
}: {
  icon: PixelIconName;
  count?: number | undefined;
  children: ReactNode;
}) {
  return (
    <>
      <PixelIcon name={icon} />
      {count === undefined ? null : <span className="text-base leading-none">{count}</span>}
      <span className="text-center leading-none">{children}</span>
    </>
  );
}

/** What a listener can press on a track. A press on Like or "I'd play it" sends the form. */
export function Rail({
  track,
  state,
  press,
  onChat,
  onDownload,
  onMore,
}: {
  track: FeedTrack;
  state: ReactionState;
  press: (formData: FormData) => void;
  onChat: () => void;
  onDownload: () => void;
  onMore: () => void;
}) {
  const t = useTranslations("pool.feed");
  const { numbers, marks, own } = track;
  const countOf = (name: "like" | "wouldPlay") => {
    if (numbers === null) return undefined;
    // The numbers were read with the track, so this listener's newer press comes on top.
    return (
      numbers[name === "like" ? "likes" : "wouldPlay"] + Number(state[name]) - Number(marks[name])
    );
  };
  return (
    <div className={styles.rail}>
      {own ? (
        <>
          <p className={ACTION}>
            <Inside icon="heart" count={own.likes}>
              {t("likes", { count: own.likes })}
            </Inside>
          </p>
          <p className={ACTION}>
            <Inside icon="disc" count={own.wouldPlay}>
              {t("wouldPlayIt")}
            </Inside>
          </p>
        </>
      ) : (
        // The buttons stay usable while a press is saved, and the one with the focus keeps it.
        <form action={press} className="contents">
          <button
            type="submit"
            name="reaction"
            value="like"
            aria-pressed={state.like}
            className={cn(ACTION, PRESS, state.like && "text-primary-ink")}
          >
            <Inside icon={state.like ? "heart" : "heartLine"} count={countOf("like")}>
              {t("like")}
            </Inside>
          </button>
          <button
            type="submit"
            name="reaction"
            value="wouldPlay"
            aria-pressed={state.wouldPlay}
            className={cn(ACTION, PRESS, state.wouldPlay && "text-success")}
          >
            <Inside icon="disc" count={countOf("wouldPlay")}>
              {t("wouldPlay")}
            </Inside>
          </button>
        </form>
      )}
      {own === null && track.takesMessages ? (
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={t("messageLabel", { track: track.title })}
          onClick={onChat}
          className={cn(ACTION, PRESS)}
        >
          <Inside icon="chat">{t("message")}</Inside>
        </button>
      ) : null}
      {track.download?.state === "open" ? (
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={t("download.buttonLabel", { track: track.title })}
          onClick={onDownload}
          className={cn(ACTION, PRESS)}
        >
          <Inside icon="download">{t("download.button")}</Inside>
        </button>
      ) : null}
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={t("moreLabel", { track: track.title })}
        onClick={onMore}
        className={cn(ACTION, PRESS)}
      >
        <Inside icon="more">{t("more")}</Inside>
      </button>
    </div>
  );
}
