import { getTranslations } from "next-intl/server";
import { instagramProfileUrl } from "@/server/domain/assisted-queue";
import { formatWhatsAppNumber } from "@/server/domain/contacts/whatsapp-number";
import type { ContactDetails } from "@/server/repositories/contacts";

/** How to reach this person, readable without opening the edit form. */
export async function ContactWays({ contact }: { contact: ContactDetails }) {
  const t = await getTranslations("contacts.channels");
  const ways: { channel: Parameters<typeof t>[0]; text: string; href: string | null }[] = [];
  if (contact.email) ways.push({ channel: "email", text: contact.email, href: null });
  if (contact.soundcloudUrl) {
    ways.push({
      channel: "soundcloud",
      text: lastSegment(contact.soundcloudUrl),
      href: contact.soundcloudUrl,
    });
  }
  if (contact.trackstackInboxUrl) {
    ways.push({
      channel: "trackstack",
      text: lastSegment(contact.trackstackInboxUrl),
      href: contact.trackstackInboxUrl,
    });
  }
  if (contact.instagramHandle) {
    ways.push({
      channel: "instagram",
      text: `@${contact.instagramHandle}`,
      href: instagramProfileUrl(contact.instagramHandle),
    });
  }
  // No link, like email: a message from here would skip the opt-out check and carry no private link.
  if (contact.whatsappNumber) {
    ways.push({
      channel: "whatsapp",
      text: formatWhatsAppNumber(contact.whatsappNumber),
      href: null,
    });
  }
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
      {ways.map(({ channel, text, href }) => (
        <li key={channel} className="min-w-0 break-words">
          <span className="text-muted-foreground">{t(channel)}</span>{" "}
          {href ? (
            <a
              href={href}
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-4 hover:text-primary"
            >
              {text}
            </a>
          ) : (
            text
          )}
        </li>
      ))}
    </ul>
  );
}

function lastSegment(url: string): string {
  return url.slice(url.lastIndexOf("/") + 1);
}
