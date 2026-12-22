import { Fragment } from "react";
import { useTranslations } from "next-intl";
import type { DeliveryChannel } from "@/server/db/schema/contacts";
import { emailLines, type EmailButton, type EmailPart } from "@/server/domain/email-buttons";

/** What a message looks like in an inbox: dark text on white, in the mail app's own font. */
export function MessagePaper({
  channel,
  subject,
  from,
  to,
  body,
  buttons = null,
}: {
  channel: DeliveryChannel;
  subject: string | null;
  from: string;
  to: string;
  /** As delivered, with the private link masked. */
  body: string;
  /** The email goes out with these links as buttons (Pro); null for plain text. */
  buttons?: readonly EmailButton[] | null;
}) {
  const t = useTranslations("campaigns.message.preview");
  const tChannels = useTranslations("sent.channels");
  return (
    <div className="bg-white p-5 font-[Helvetica,Arial,sans-serif] text-[15px] leading-relaxed break-words text-neutral-900">
      <div className="mb-4 flex flex-col gap-1 border-b border-neutral-300 pb-3">
        {channel === "email" ? (
          <p dir="auto" className="text-[17px] leading-snug font-bold">
            {subject === null || subject === "" ? (
              <span className="font-normal text-neutral-500">{t("noSubject")}</span>
            ) : (
              subject
            )}
          </p>
        ) : null}
        <p className="text-sm text-neutral-600">
          {channel === "email"
            ? t("byEmail", { from, to })
            : t("direct", { to, channel: tChannels(channel) })}
        </p>
      </div>
      <div dir="auto" className="whitespace-pre-wrap" data-testid="message-preview">
        {buttons === null ? (
          <WithLinks text={body} />
        ) : (
          <WithButtons text={body} buttons={buttons} />
        )}
      </div>
    </div>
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

/** The email's HTML part as mail apps show it: the same lines, LinkTrack's links as buttons. */
function WithButtons({ text, buttons }: { text: string; buttons: readonly EmailButton[] }) {
  return emailLines(text, buttons).map((line, index) => (
    <Fragment key={index}>
      {index > 0 ? "\n" : null}
      {line.map((part, partIndex) => (
        <EmailPartView key={partIndex} part={part} />
      ))}
    </Fragment>
  ));
}

function EmailPartView({ part }: { part: EmailPart }) {
  switch (part.kind) {
    case "text":
      return part.text;
    case "link":
      return <span className="break-all text-blue-700">{part.url}</span>;
    case "button":
      // Looks like the email's button; here it leads nowhere, like the masked link.
      return (
        <span className="my-1.5 inline-block rounded-lg border border-[#a63c0c] bg-[#ff7527] px-5 py-3 font-bold tracking-[0.2px] text-[#170d08]">
          {part.label}
        </span>
      );
  }
}
