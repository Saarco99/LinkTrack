/** What a page says when public/notifications.js asks whether it goes to the page of a press. */
export type PressAnswer =
  /** It shows that page already. */
  | "there"
  | "here"
  /** It is not a page of the app: better a new window. */
  | "no";

/**
 * Hears when somebody pressed a notification while this page was open. Every
 * page but those for recipients listens, because an iPhone has one window and
 * sends a press to whatever is in it, without a question.
 */
export function hearPresses({
  answer,
  open,
}: {
  answer: (path: unknown) => PressAnswer;
  open: (path: unknown) => void;
}): () => void {
  // Missing in some private windows.
  const messages = navigator.serviceWorker as ServiceWorkerContainer | undefined;
  if (!messages) return () => undefined;
  const onMessage = ({ data, ports }: MessageEvent<{ type?: unknown; path?: unknown } | null>) => {
    if (data?.type === "linktrack:ask") ports[0]?.postMessage(answer(data.path));
    if (data?.type === "linktrack:open") open(data.path);
  };
  messages.addEventListener("message", onMessage);
  // While a page is still being read, messages wait for this.
  messages.startMessages();
  return () => messages.removeEventListener("message", onMessage);
}

/** Over the sign-in where somebody has to, which keeps the page for after it. */
export const openPathOf = (path: string) =>
  `/notifications/open?to=${encodeURIComponent(path)}` as const;
