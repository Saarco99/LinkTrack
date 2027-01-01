"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useId, useState } from "react";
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

/** Says which text a platform gets, and changes that. What was dropped can be taken back. */
export function SharedText({
  channel,
  values,
  onChange,
}: {
  channel: RecipientChannel;
  values: MessageValues;
  onChange: (values: MessageValues) => void;
}) {
  const t = useTranslations("campaigns.message.platforms");
  const platform = useTranslations("sent.channels")(channel);
  const [dropped, setDropped] = useState<string | null>(null);
  const own = values.channels?.[channel];

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      <p role="status" className="text-muted-foreground">
        {t(own === undefined ? "getsShared" : "getsOwn", { platform })}
      </p>
      {own === undefined ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => onChange(withBody(values, channel, bodyFor(values, channel)))}
          >
            {t("writeOwn", { platform })}
          </Button>
          {dropped === null || dropped === values.body ? null : (
            <Button
              type="button"
              variant="ghost"
              onClick={() => onChange(withBody(values, channel, dropped))}
            >
              {t("takeBack")}
            </Button>
          )}
        </div>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setDropped(own);
            onChange(withoutOwnBody(values, channel));
          }}
        >
          {t("useShared")}
        </Button>
      )}
    </div>
  );
}
