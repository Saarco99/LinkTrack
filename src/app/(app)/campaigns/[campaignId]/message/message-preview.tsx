"use client";

import { ChevronLeft, ChevronRight, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { INSTAGRAM_MESSAGE_LIMIT, tooLongForChannel } from "@/server/domain/assisted-queue";
import { deriveFirstName } from "@/server/domain/merge-fields";
import type { MessageValues } from "@/server/domain/message-compose";
import {
  previewMessage,
  previewStoredBody,
  type MessagePreview,
  type PreviewSettings,
} from "@/server/domain/message-preview";
import type { PreviewData, PreviewRecipient } from "@/server/services/campaign-preview";
import { MessagePaper } from "../message-paper";
import { useTemplateText } from "../../use-template-text";

/**
 * The message as one recipient gets it, while the artist types. It runs the
 * functions that write and deliver the real message; only the private link is
 * masked, because it does not exist before the message is sent.
 */
export function MessagePreviewPanel({
  values,
  data,
  settings,
  recipientsHref,
  position,
  onPosition,
}: {
  values: MessageValues;
  data: PreviewData;
  settings: PreviewSettings;
  recipientsHref: string;
  /** Whose message is shown. Kept outside, so it stays when the preview changes its place. */
  position: number;
  onPosition: (position: number) => void;
}) {
  const t = useTranslations("campaigns.message.preview");
  const total = data.recipients.length;
  // People can be removed in another tab while this page is open.
  const index = Math.min(position, Math.max(0, total - 1));
  const real = data.recipients[index];
  const recipient: PreviewRecipient = real ?? {
    messageId: "sample",
    name: t("sampleName"),
    alias: null,
    channel: "email",
    kept: null,
    notContactable: null,
    addressBounced: false,
    catalogLine: null,
  };
  const name = deriveFirstName(recipient) ?? recipient.name;
  const blocked = recipient.notContactable ?? (recipient.addressBounced ? "address_bounced" : null);

  return (
    <section
      aria-label={t(real ? "title" : "sampleTitle", { name })}
      className="flex flex-col gap-3"
    >
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h3 className="min-w-0 font-pixel text-sm break-words text-muted-foreground">
          {t(real ? "title" : "sampleTitle", { name })}
        </h3>
        {total > 1 ? (
          <div className="flex items-center gap-3">
            <Button
              type="button"
              variant="outline"
              size="icon-lg"
              aria-label={t("previous")}
              disabled={index === 0}
              onClick={() => onPosition(index - 1)}
            >
              <ChevronLeft className="rtl:rotate-180" />
            </Button>
            <span className="font-pixel text-sm text-muted-foreground" aria-live="polite">
              {t("position", { current: index + 1, total })}
            </span>
            <Button
              type="button"
              variant="outline"
              size="icon-lg"
              aria-label={t("next")}
              disabled={index === total - 1}
              onClick={() => onPosition(index + 1)}
            >
              <ChevronRight className="rtl:rotate-180" />
            </Button>
          </div>
        ) : total === 1 ? (
          <span className="font-pixel text-sm text-muted-foreground">
            {t("position", { current: 1, total })}
          </span>
        ) : null}
      </div>

      {real ? null : (
        <p className="border-s-2 border-signal ps-3 text-sm text-muted-foreground">
          {t("sampleNotice", { name: recipient.name })}{" "}
          <Link href={recipientsHref} className="underline">
            {t("addPeople")}
          </Link>
        </p>
      )}
      {blocked ? (
        <p className="border-s-2 border-destructive ps-3 text-sm">
          {t(`blocked.${blocked}`, { name })}
        </p>
      ) : recipient.kept ? (
        <p className="border-s-2 border-signal ps-3 text-sm">
          {t(`kept.${recipient.kept.reason}`, { name })}
        </p>
      ) : null}

      <Paper recipient={recipient} name={name} values={values} data={data} settings={settings} />
    </section>
  );
}

function catalogOf({ catalogLine }: PreviewRecipient) {
  return catalogLine === null ? null : { line: catalogLine };
}

/** The message as it arrives, or why there is none yet. */
function Paper({
  recipient,
  name,
  values,
  data,
  settings,
}: {
  recipient: PreviewRecipient;
  name: string;
  values: MessageValues;
  data: PreviewData;
  settings: PreviewSettings;
}) {
  const t = useTranslations("campaigns.message.preview");
  const text = useTemplateText();

  const preview = (): MessagePreview | null => {
    if (recipient.kept === null) {
      const merge = { recipient, artist: data.artist, track: data.track };
      return previewMessage(values, recipient.channel, merge, settings, catalogOf(recipient));
    }
    const { subject, body } = recipient.kept;
    const shown =
      body === null
        ? null
        : previewStoredBody(body, recipient.channel, settings, catalogOf(recipient));
    return shown === null ? null : { ok: true, subject, body: shown };
  };
  const message = preview();

  const problem = (): string | null => {
    if (message === null) return t("noText");
    if (message.ok) return null;
    if (message.error === "invalid_template") return t("invalid");
    const fields = text.fields(message.fields);
    return message.error === "unsafe_values"
      ? t("unsafe", { name, fields })
      : t("missing", { name, fields, count: message.fields.length });
  };

  if (message === null || !message.ok) {
    return (
      <p role="status" className="border-2 border-dashed border-border p-5 text-sm">
        {problem()}
      </p>
    );
  }
  return (
    <article className="flex flex-col gap-2">
      <MessagePaper
        channel={recipient.channel}
        subject={message.subject}
        from={data.fromName ?? data.artist.displayName}
        to={recipient.name}
        body={message.body}
      />
      {tooLongForChannel(recipient.channel, message.body) ? (
        <p role="status" className="flex items-start gap-2 text-sm font-medium text-signal">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {t("tooLongForInstagram", { limit: INSTAGRAM_MESSAGE_LIMIT })}
        </p>
      ) : null}
    </article>
  );
}
