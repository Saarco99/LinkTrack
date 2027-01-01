"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useId, useRef } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import type { RecipientChannel } from "@/server/domain/campaigns";
import {
  bodyFor,
  withBody,
  withoutOwnBody,
  type MessageValues,
} from "@/server/domain/message-compose";

/** Whose text is being written: everyone's, or that of one platform in the campaign. */
export function ChannelTabs({
  channels,
  picked,
  values,
  broken,
  onPick,
}: {
  channels: readonly RecipientChannel[];
  /** Null: everyone. */
  picked: RecipientChannel | null;
  values: MessageValues;
  /** The texts with a problem that has to be fixed before saving. */
  broken: readonly (RecipientChannel | null)[];
  onPick: (channel: RecipientChannel | null) => void;
}) {
  const t = useTranslations("campaigns.message.platforms");
  const tChannels = useTranslations("sent.channels");
  const format = useFormatter();
  const noteId = useId();
  const shared = channels.filter((channel) => values.channels?.[channel] === undefined);
  const hasOwn = shared.length < channels.length;

  return (
    <fieldset className="min-w-0" aria-describedby={hasOwn && picked === null ? noteId : undefined}>
      <legend className="mb-2 font-pixel text-sm text-muted-foreground">{t("legend")}</legend>
      <div className="flex flex-wrap gap-2">
        {[null, ...channels].map((channel) => {
          const own = channel !== null && !shared.includes(channel);
          return (
            <Button
              key={channel ?? "everyone"}
              type="button"
              variant={picked === channel ? "default" : "outline"}
              aria-pressed={picked === channel}
              onClick={() => onPick(channel)}
            >
              {channel === null ? t("everyone") : tChannels(channel)}
              {own ? (
                <>
                  <span aria-hidden className="size-2 shrink-0 bg-current" />
                  <span className="sr-only">{t("hasOwn")}</span>
                </>
              ) : null}
              {broken.includes(channel) ? (
                <>
                  <span aria-hidden>!</span>
                  <span className="sr-only">{t("hasProblem")}</span>
                </>
              ) : null}
            </Button>
          );
        })}
      </div>
      {hasOwn && picked === null ? (
        <p id={noteId} className="mt-2 text-sm text-muted-foreground">
          {shared.length === 0
            ? t("nobodyShared")
            : t("sharedBy", { platforms: format.list(shared.map((each) => tChannels(each))) })}
        </p>
      ) : null}
    </fieldset>
  );
}

/**
 * Says which text a platform gets, and changes that. What was dropped can be
 * taken back. The button that was pressed goes away, so the keyboard moves on.
 */
export function SharedText({
  channel,
  hasPeople,
  values,
  dropped,
  onDrop,
  onChange,
  focusText,
}: {
  channel: RecipientChannel;
  /** Somebody in the campaign is reached there. */
  hasPeople: boolean;
  values: MessageValues;
  /** The text of its own that it had before, if it was dropped on this page. */
  dropped: string | undefined;
  onDrop: (body: string) => void;
  onChange: (values: MessageValues) => void;
  /** Puts the caret in the message that is on screen now. */
  focusText: () => void;
}) {
  const t = useTranslations("campaigns.message.platforms");
  const platform = useTranslations("sent.channels")(channel);
  const writeOwn = useRef<HTMLButtonElement>(null);
  const own = values.channels?.[channel];
  const write = (body: string) => {
    flushSync(() => onChange(withBody(values, channel, body)));
    focusText();
  };
  const drop = (body: string) => {
    flushSync(() => {
      onDrop(body);
      onChange(withoutOwnBody(values, channel));
    });
    // Without people on it the platform is gone, and the text for everyone is there.
    if (writeOwn.current) writeOwn.current.focus();
    else focusText();
  };

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      <p role="status" className="text-muted-foreground">
        {t(!hasPeople ? "nobodyThere" : own === undefined ? "getsShared" : "getsOwn", { platform })}
      </p>
      {own === undefined ? (
        <div className="flex flex-wrap gap-2">
          <Button
            ref={writeOwn}
            type="button"
            variant="outline"
            onClick={() => write(bodyFor(values, channel))}
          >
            {t("writeOwn", { platform })}
          </Button>
          {dropped === undefined || dropped === values.body ? null : (
            <Button type="button" variant="ghost" onClick={() => write(dropped)}>
              {t("takeBack")}
            </Button>
          )}
        </div>
      ) : (
        <Button type="button" variant="outline" size="sm" onClick={() => drop(own)}>
          {t("useShared")}
        </Button>
      )}
    </div>
  );
}
