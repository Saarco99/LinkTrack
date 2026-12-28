import type { MessageState } from "./message-state";

export type MessageLabel = MessageState | "opened" | "played" | "replied" | "bounced";

/**
 * The one word shown for a message. Once it was sent, that is the furthest
 * thing the recipient did. Until then, and when it failed, its own state is
 * what the artist has to know, whatever happened on the listening page. An
 * email that came back says so: this person may have opened another one.
 * `plays` counts real plays only, more than five seconds.
 */
export function messageLabel(message: {
  state: MessageState;
  firstViewedAt: Date | null;
  plays: number;
  /** To any of the messages they got in the campaign, like the opens and plays. */
  replied: boolean;
  bounced: boolean;
}): MessageLabel {
  if (message.bounced) return "bounced";
  if (message.state !== "sent") return message.state;
  if (message.replied) return "replied";
  if (message.plays > 0) return "played";
  return message.firstViewedAt === null ? "sent" : "opened";
}

/** Sent stays neutral, so what the recipient did stands out. */
export function messageLabelVariant(label: MessageLabel): "secondary" | "success" | "destructive" {
  switch (label) {
    case "failed":
    case "bounced":
      return "destructive";
    case "opened":
    case "played":
    case "replied":
      return "success";
    default:
      return "secondary";
  }
}
