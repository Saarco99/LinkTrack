import { beforeEach, describe, expect, it, vi } from "vitest";
import { idleFormState } from "@/lib/form";

const { requireMember, createTicket } = vi.hoisted(() => ({
  requireMember: vi.fn(),
  createTicket: vi.fn(),
}));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_VERSION: "1.4.0" }) }));
vi.mock("@/server/auth/session", () => ({ requireMember }));
vi.mock("@/server/repositories/support-tickets", () => ({ createTicket }));

const { submitTicketAction } = await import("./actions");

function submit(fields: Record<string, string>) {
  const formData = new FormData();
  for (const [name, value] of Object.entries(fields)) formData.set(name, value);
  return submitTicketAction(idleFormState, formData);
}

beforeEach(() => {
  vi.clearAllMocks();
  requireMember.mockResolvedValue({
    user: { id: "user-1" },
    membership: { workspaceId: "workspace-1" },
  });
  createTicket.mockResolvedValue({ ok: true, id: "ticket-1" });
});

describe("submitTicketAction", () => {
  it("stores nothing for someone who is not signed in", async () => {
    requireMember.mockRejectedValue(new Error("NEXT_REDIRECT"));
    await expect(submit({ message: "Broken" })).rejects.toThrow("NEXT_REDIRECT");
    expect(createTicket).not.toHaveBeenCalled();
  });

  it("stores the report for the member's own workspace and account, path only", async () => {
    expect(await submit({ message: " It froze. ", page: "/campaigns/new?token=x" })).toEqual({
      status: "saved",
    });
    expect(createTicket).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      userId: "user-1",
      ticket: { message: "It froze.", page: "/campaigns/new" },
      appVersion: "1.4.0",
    });
  });

  it("asks for what happened", async () => {
    expect(await submit({ message: "  ", page: "/sent" })).toEqual({
      status: "error",
      values: { message: "  ", page: "/sent" },
      fieldErrors: { message: "required" },
    });
    expect(createTicket).not.toHaveBeenCalled();
  });

  it("says so when the account sent too many reports", async () => {
    createTicket.mockResolvedValue({ ok: false, error: "rate_limited" });
    expect(await submit({ message: "Again" })).toMatchObject({
      status: "error",
      formError: "rate_limited",
      values: { message: "Again" },
    });
  });
});
