import { useTranslations } from "next-intl";
import type { DeliveryChannel } from "@/server/db/schema/contacts";

/** What a message looks like in an inbox: dark text on white, in the mail app's own font. */
export function MessagePaper({
  channel,
  subject,
  from,
  to,
  body,
}: {
  channel: DeliveryChannel;
  subject: string | null;
  from: string;
  to: string;
  /** As delivered, with the private link masked. */
  body: string;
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
        <WithLinks text={body} />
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
