import { findAccount } from "@/server/auth/session";
import { kindsOf } from "@/server/domain/phone-news";
import { publicPushKey, readNotificationSettings } from "@/server/services/phone-devices";
import { NotificationsCard } from "./notifications-card";

/** The switch for notifications on this device, and what they are about (ADR-0009). */
export async function NotificationsSection({ place }: { place: "account" | "pool" }) {
  const account = await findAccount();
  if (!account) return null;
  // On the page already, because the browser's question must not wait for the server.
  const [settings, publicKey] = await Promise.all([
    readNotificationSettings({ userId: account.user.id, sessionId: account.sessionId }),
    publicPushKey(),
  ]);
  return (
    <NotificationsCard
      place={place}
      publicKey={publicKey}
      settings={settings}
      kinds={kindsOf(account)}
    />
  );
}
