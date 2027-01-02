import { describe, expect, it } from "vitest";
import {
  TICKET_MESSAGE_MAX,
  TICKET_PAGE_MAX,
  cleanPagePath,
  planTicketUpdate,
  ticketInputSchema,
  ticketUpdateSchema,
} from "./support-tickets";

describe("cleanPagePath", () => {
  it("keeps an app path as it is", () => {
    expect(cleanPagePath("/campaigns/new")).toBe("/campaigns/new");
    expect(cleanPagePath("  /tracks  ")).toBe("/tracks");
  });

  it("drops query strings and fragments, which can carry tokens", () => {
    expect(cleanPagePath("/reset-password?token=abc123")).toBe("/reset-password");
    expect(cleanPagePath("/help#sending")).toBe("/help");
    expect(cleanPagePath("/sent?filter=x#top")).toBe("/sent");
  });

  it("keeps only the path of a full web address", () => {
    expect(cleanPagePath("https://app.example.com/contacts?q=ada")).toBe("/contacts");
  });

  it("hides the secret part of listening and report links", () => {
    expect(cleanPagePath("/l/Zm9vYmFyYmF6cXV4cXV1eA/feedback")).toBe("/l/…");
    expect(cleanPagePath("/r/Zm9vYmFyYmF6cXV4cXV1eA")).toBe("/r/…");
    expect(cleanPagePath("/join/Zm9vYmFyYmF6cXV4cXV1eA")).toBe("/join/…");
    expect(cleanPagePath("https://app.example.com/l/abc?x=1")).toBe("/l/…");
  });

  it("hides any long random-looking part, but keeps record ids", () => {
    expect(cleanPagePath("/x/AbCdEfGhIjKlMnOpQrStUvWx12")).toBe("/x/…");
    expect(cleanPagePath("/tracks/7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11")).toBe(
      "/tracks/7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11",
    );
    expect(cleanPagePath("/settings/deliverability-and-sending")).toBe(
      "/settings/deliverability-and-sending",
    );
  });

  it("keeps words the artist typed, on one line", () => {
    expect(cleanPagePath("The campaign\npage")).toBe("The campaign page");
  });

  it("returns null for nothing, and cuts long text", () => {
    expect(cleanPagePath(undefined)).toBeNull();
    expect(cleanPagePath("   ")).toBeNull();
    expect(cleanPagePath("?token=abc")).toBeNull();
    expect(cleanPagePath(`/${"a-".repeat(200)}`)?.length).toBe(TICKET_PAGE_MAX);
  });

  it("does not treat a protocol-relative address as a path", () => {
    expect(cleanPagePath("//evil.example.com/l/abc")).toBe("/l/…");
  });
});

describe("ticketInputSchema", () => {
  it("needs what happened, with Windows line ends made plain", () => {
    expect(ticketInputSchema.parse({ message: " It froze\r\nagain. ", page: "/sent?x=1" })).toEqual(
      { message: "It froze\nagain.", page: "/sent" },
    );
    expect(ticketInputSchema.parse({ message: "Broken" })).toEqual({
      message: "Broken",
      page: null,
    });
  });

  it("refuses empty and overly long messages", () => {
    const empty = ticketInputSchema.safeParse({ message: "  \n " });
    expect(empty.success ? null : empty.error.issues[0]?.message).toBe("required");
    const long = ticketInputSchema.safeParse({ message: "a".repeat(TICKET_MESSAGE_MAX + 1) });
    expect(long.success ? null : long.error.issues[0]?.message).toBe("too_long");
    expect(ticketInputSchema.safeParse({ message: "a".repeat(TICKET_MESSAGE_MAX) }).success).toBe(
      true,
    );
  });
});

describe("ticketUpdateSchema", () => {
  it("reads a reply and a status", () => {
    expect(ticketUpdateSchema.parse({ reply: " Fixed.\r\n ", status: "answered" })).toEqual({
      reply: "Fixed.",
      status: "answered",
    });
    expect(ticketUpdateSchema.parse({ status: "closed" })).toEqual({
      reply: null,
      status: "closed",
    });
  });

  it("refuses an unknown status and a reply that is too long", () => {
    const status = ticketUpdateSchema.safeParse({ status: "deleted" });
    expect(status.success ? null : status.error.issues[0]?.message).toBe("status");
    const long = ticketUpdateSchema.safeParse({ reply: "a".repeat(4001), status: "answered" });
    expect(long.success ? null : long.error.issues[0]?.message).toBe("too_long");
  });
});

describe("planTicketUpdate", () => {
  const open = { status: "open" as const, reply: null };

  it("answers a ticket", () => {
    expect(planTicketUpdate(open, { reply: "Fixed now.", status: "answered" })).toEqual({
      ok: true,
      reply: "Fixed now.",
      status: "answered",
      replyChanged: true,
      statusChanged: true,
    });
  });

  it("keeps the earlier reply when the field comes back empty", () => {
    const answered = { status: "answered" as const, reply: "Fixed now." };
    expect(planTicketUpdate(answered, { reply: null, status: "closed" })).toEqual({
      ok: true,
      reply: "Fixed now.",
      status: "closed",
      replyChanged: false,
      statusChanged: true,
    });
  });

  it("notices when nothing changed", () => {
    const answered = { status: "answered" as const, reply: "Fixed now." };
    expect(planTicketUpdate(answered, { reply: "Fixed now.", status: "answered" })).toMatchObject({
      ok: true,
      replyChanged: false,
      statusChanged: false,
    });
  });

  it("closes or reopens a ticket without a reply", () => {
    expect(planTicketUpdate(open, { reply: null, status: "closed" })).toMatchObject({
      ok: true,
      reply: null,
      status: "closed",
      replyChanged: false,
      statusChanged: true,
    });
  });

  it("will not mark a ticket answered without a reply", () => {
    expect(planTicketUpdate(open, { reply: null, status: "answered" })).toEqual({
      ok: false,
      error: "reply_required",
    });
  });
});
