import { beforeEach, describe, expect, it, vi } from "vitest";
import { idleFormState } from "@/lib/form";

const { requireAdmin, updateTicket, sendSystemEmail } = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  updateTicket: vi.fn(),
  sendSystemEmail: vi.fn(),
}));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/server", () => ({ after: (task: () => unknown) => task() }));
vi.mock("@/lib/env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/env")>()),
  env: () => ({ APP_URL: "https://app.example.com" }),
}));
vi.mock("@/server/auth/admin", () => ({ requireAdmin }));
vi.mock("@/server/repositories/support-tickets", () => ({ updateTicket }));
vi.mock("@/server/services/system-mail", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/services/system-mail")>()),
  sendSystemEmail,
}));

const { updateTicketAction } = await import("./actions");

const TICKET = "7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11";
const to = { address: "nova@example.com", name: "Nova" };

function submit(fields: Record<string, string>, ticketId = TICKET) {
  const formData = new FormData();
  for (const [name, value] of Object.entries(fields)) formData.set(name, value);
  return updateTicketAction(ticketId, idleFormState, formData);
}

beforeEach(() => {
  vi.clearAllMocks();
  requireAdmin.mockResolvedValue({ user: { id: "admin-1" } });
  updateTicket.mockResolvedValue({ ok: true, replyChanged: true, to });
  sendSystemEmail.mockResolvedValue({ kind: "sent" });
});

describe("updateTicketAction", () => {
  it("does nothing for someone who is not an admin", async () => {
    requireAdmin.mockRejectedValue(new Error("not found"));
    await expect(submit({ reply: "Fixed.", status: "answered" })).rejects.toThrow("not found");
    expect(updateTicket).not.toHaveBeenCalled();
    expect(sendSystemEmail).not.toHaveBeenCalled();
  });

  it("saves the answer and tells the artist where to read it", async () => {
    expect(await submit({ reply: "Fixed now.\r\nThanks!", status: "answered" })).toEqual({
      status: "saved",
    });
    expect(updateTicket).toHaveBeenCalledWith({
      ticketId: TICKET,
      actorUserId: "admin-1",
      update: { reply: "Fixed now.\nThanks!", status: "answered" },
    });
    expect(sendSystemEmail).toHaveBeenCalledTimes(1);
    const [recipient, email, kind] = sendSystemEmail.mock.calls[0] ?? [];
    expect(recipient).toEqual(to);
    expect(kind).toBe("ticketAnswered");
    expect(email.body).toContain("https://app.example.com/help/report");
    expect(email.body).not.toContain("Fixed now.");
  });

  it("sends no email when only the status changed", async () => {
    updateTicket.mockResolvedValue({ ok: true, replyChanged: false, to });
    expect(await submit({ status: "closed" })).toEqual({ status: "saved" });
    expect(sendSystemEmail).not.toHaveBeenCalled();
  });

  it("explains a refusal and keeps what was typed", async () => {
    updateTicket.mockResolvedValue({ ok: false, error: "reply_required" });
    expect(await submit({ status: "answered" })).toMatchObject({
      status: "error",
      fieldErrors: { reply: "reply_required" },
    });
    expect(await submit({ reply: "Hi", status: "gone" })).toMatchObject({
      status: "error",
      values: { reply: "Hi", status: "gone" },
      fieldErrors: { status: "status" },
    });
    expect(await submit({ reply: "Hi", status: "open" }, "not-an-id")).toMatchObject({
      formError: "not_found",
    });
    updateTicket.mockResolvedValue({ ok: false, error: "not_found" });
    expect(await submit({ reply: "Hi", status: "answered" })).toMatchObject({
      formError: "not_found",
    });
    expect(sendSystemEmail).not.toHaveBeenCalled();
  });
});
