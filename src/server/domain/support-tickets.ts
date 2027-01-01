import { z } from "zod";

/**
 * Problem reports ("tickets") artists send to the people who run the
 * instance. Pure rules only: what a report may hold, and how an admin's
 * answer changes it.
 */

export const TICKET_STATUSES = ["open", "answered", "closed"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const TICKET_MESSAGE_MAX = 4000;
export const TICKET_REPLY_MAX = 4000;
export const TICKET_PAGE_MAX = 200;

/**
 * Reports one account may send in a rolling hour: plenty for someone who
 * keeps hitting problems, too few to flood the admin's list.
 */
export const TICKETS_PER_ACCOUNT = { max: 5, windowSeconds: 60 * 60 } as const;

export const TICKET_FIELDS = ["message", "page"] as const;
export const TICKET_UPDATE_FIELDS = ["reply", "status"] as const;

const HIDDEN = "…";
// Public pages whose first path part is a secret: listening and shared report links.
const SECRET_ROUTES = new Set(["l", "r", "join"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A long base64url run with capitals or digits reads as a token, not a page name. */
function looksSecret(segment: string): boolean {
  return (
    segment.length >= 20 &&
    /^[A-Za-z0-9_-]+$/.test(segment) &&
    /[A-Z0-9]/.test(segment) &&
    !UUID.test(segment)
  );
}

function cleanPath(path: string): string {
  const segments = path.split("/").filter((segment) => segment !== "");
  if (segments.length === 0) return "/";
  const [first] = segments;
  if (first && SECRET_ROUTES.has(first)) return `/${first}/${HIDDEN}`;
  return `/${segments.map((segment) => (looksSecret(segment) ? HIDDEN : segment)).join("/")}`;
}

/**
 * Which page the artist was on, safe to store: the path alone, without the
 * query string or fragment (where tokens travel) and with secret parts of
 * public links hidden. Anything that is not a path or web address is words
 * the artist typed, kept on one line.
 */
export function cleanPagePath(raw: string | undefined | null): string | null {
  const value = (raw ?? "").replace(/\s+/g, " ").trim();
  if (value === "") return null;
  let cleaned: string;
  if (/^https?:\/\//i.test(value) && URL.canParse(value)) {
    cleaned = cleanPath(new URL(value).pathname);
  } else if (value.startsWith("/") || value.startsWith("?") || value.startsWith("#")) {
    const path = value.split(/[?#]/, 1)[0] ?? "";
    if (path === "") return null;
    // "//host/path" is a web address without its scheme: keep only the path.
    const withoutHost = path.startsWith("//") ? path.replace(/^\/\/[^/]*/, "") : path;
    cleaned = cleanPath(withoutHost);
  } else {
    cleaned = value;
  }
  return cleaned.slice(0, TICKET_PAGE_MAX);
}

// Browsers send a text area with Windows line ends.
const longText = (max: number) =>
  z
    .string()
    .transform((value) => value.replace(/\r\n?/g, "\n").trim())
    .pipe(z.string().max(max, { error: "too_long" }));

/** A new report, as the form sends it (blank fields arrive as undefined). */
export const ticketInputSchema = z.object({
  message: z
    .string({ error: "required" })
    .transform((value) => value.replace(/\r\n?/g, "\n").trim())
    .pipe(z.string().min(1, { error: "required" }).max(TICKET_MESSAGE_MAX, { error: "too_long" })),
  page: z
    .string()
    .optional()
    .transform((value) => cleanPagePath(value)),
});
export type TicketInput = z.infer<typeof ticketInputSchema>;

/** An admin's answer: an optional reply and the status to leave the ticket in. */
export const ticketUpdateSchema = z.object({
  reply: longText(TICKET_REPLY_MAX)
    .optional()
    .transform((value) => (value ? value : null)),
  status: z.enum(TICKET_STATUSES, { error: "status" }),
});
export type TicketUpdate = z.infer<typeof ticketUpdateSchema>;

export type TicketUpdatePlan =
  | {
      ok: true;
      reply: string | null;
      status: TicketStatus;
      replyChanged: boolean;
      statusChanged: boolean;
    }
  | { ok: false; error: "reply_required" };

/**
 * What saving the admin's form does. An empty reply field keeps the earlier
 * reply (a reply, once sent, is not taken back), and "answered" needs one.
 */
export function planTicketUpdate(
  current: { status: TicketStatus; reply: string | null },
  update: TicketUpdate,
): TicketUpdatePlan {
  const reply = update.reply ?? current.reply;
  if (update.status === "answered" && reply === null) return { ok: false, error: "reply_required" };
  return {
    ok: true,
    reply,
    status: update.status,
    replyChanged: reply !== current.reply,
    statusChanged: update.status !== current.status,
  };
}
