import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "next-intl/server";
import type { ReactNode } from "react";
import { CLIENT_MESSAGES, pickMessages, type ClientMessageArea } from "@/i18n/client-messages";

/**
 * Gives the client components of an area their messages. The root layout sends
 * none, so a layout whose pages have client components with text needs this.
 */
export async function ClientMessages({
  area,
  children,
}: {
  area: ClientMessageArea;
  children: ReactNode;
}) {
  const messages = pickMessages(await getMessages(), CLIENT_MESSAGES[area]);
  return <NextIntlClientProvider messages={messages}>{children}</NextIntlClientProvider>;
}
