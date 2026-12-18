"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { deriveFirstName } from "@/server/domain/merge-fields";
import type { MessageValues } from "@/server/domain/message-compose";
import {
  previewMessage,
  previewStoredBody,
  type MessagePreview,
  type PreviewSettings,
} from "@/server/domain/message-preview";
import type { PreviewData, PreviewRecipient } from "@/server/repositories/campaigns";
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
}: {
  values: MessageValues;
  data: PreviewData;
  settings: PreviewSettings;
  recipientsHref: string;
}) {
  const t = useTranslations("campaigns.message.preview");
  const [position, setPosition] = useState(0);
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
              onClick={() => setPosition(index - 1)}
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
              onClick={() => setPosition(index + 1)}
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

/** What the message looks like in an inbox: dark text on white, in the mail app's own font. */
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
  const tChannels = useTranslations("sent.channels");
  const text = useTemplateText();

  const preview = (): MessagePreview | null => {
    if (recipient.kept === null) {
      const merge = { recipient, artist: data.artist, track: data.track };
      return previewMessage(values, recipient.channel, merge, settings);
    }
    const { subject, body } = recipient.kept;
    const shown = body === null ? null : previewStoredBody(body, recipient.channel, settings);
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
    <article className="bg-white p-5 font-[Helvetica,Arial,sans-serif] text-[15px] leading-relaxed break-words text-neutral-900">
      <header className="mb-4 flex flex-col gap-1 border-b border-neutral-300 pb-3">
        {recipient.channel === "email" ? (
          <p dir="auto" className="text-[17px] leading-snug font-bold">
            {message.subject === null || message.subject === "" ? (
              <span className="font-normal text-neutral-500">{t("noSubject")}</span>
            ) : (
              message.subject
            )}
          </p>
        ) : null}
        <p className="text-sm text-neutral-600">
          {recipient.channel === "email"
            ? t("byEmail", { from: data.fromName ?? data.artist.displayName, to: recipient.name })
            : t("direct", { to: recipient.name, channel: tChannels(recipient.channel) })}
        </p>
      </header>
      <div dir="auto" className="whitespace-pre-wrap" data-testid="message-preview">
        <WithLinks text={message.body} />
      </div>
    </article>
  );
}

/** Mail apps make addresses in plain text clickable; here they only look it. */
function WithLinks({ text }: { text: string }) {
  return text.split(/(https?:\/\/\S+)/g).map((part, index) =>
    index % 2 === 1 ? (
      <span key={index} className="break-all text-blue-700">
        {part}
      </span>
    ) : (
      part
    ),
  );
}
