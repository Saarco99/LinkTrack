import { askServer } from "@/components/press-notice";
import { authClient } from "@/lib/auth-client";
import { stopNotifications } from "@/lib/phone-notifications";

/**
 * Signs this browser out and ends its notifications. Without an answer the
 * person is still signed in: the page stays, and its `PressNotice` says it.
 * Only after `true` may the caller forget what is unsaved and leave the page.
 */
export async function endSession(): Promise<boolean> {
  const { reached } = await askServer(async () => {
    const { error } = await authClient.signOut();
    // Any other refusal means that there is no sign-in left to end.
    if (error && error.status >= 500) throw new Error("no answer");
  });
  if (reached) await stopNotifications();
  return reached;
}
