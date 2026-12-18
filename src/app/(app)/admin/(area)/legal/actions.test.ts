import { beforeEach, describe, expect, it, vi } from "vitest";
import { idleFormState } from "@/lib/form";

const { requireAdmin, publishLegalPage, saveLegalPage } = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  publishLegalPage: vi.fn(),
  saveLegalPage: vi.fn(),
}));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@/server/auth/admin", () => ({ requireAdmin }));
vi.mock("@/server/repositories/legal-pages", () => ({ publishLegalPage, saveLegalPage }));

const { saveLegalPageAction } = await import("./actions");

function submit(slug: string, body: string, intent: string) {
  const formData = new FormData();
  formData.set("body", body);
  formData.set("intent", intent);
  return saveLegalPageAction(slug, idleFormState, formData);
}

beforeEach(() => {
  vi.clearAllMocks();
  requireAdmin.mockResolvedValue({ user: { id: "admin-1" } });
});

describe("saveLegalPageAction", () => {
  it("does nothing for someone who is not an admin", async () => {
    requireAdmin.mockRejectedValue(new Error("not found"));
    await expect(submit("terms", "Text.", "publish")).rejects.toThrow("not found");
    expect(publishLegalPage).not.toHaveBeenCalled();
    expect(saveLegalPage).not.toHaveBeenCalled();
  });

  it("saves a draft without publishing it, unfinished parts and all", async () => {
    expect(await submit("terms", " # Terms\r\n\r\nFor [[name]]. ", "draft")).toEqual({
      status: "saved",
    });
    expect(saveLegalPage).toHaveBeenCalledWith({
      slug: "terms",
      body: "# Terms\n\nFor [[name]].",
      actorUserId: "admin-1",
    });
    expect(publishLegalPage).not.toHaveBeenCalled();
  });

  it("publishes finished text only", async () => {
    expect(await submit("refunds", "Ask [[address]].", "publish")).toMatchObject({
      status: "error",
      values: { body: "Ask [[address]]." },
      fieldErrors: { body: "unfinished" },
    });
    expect(publishLegalPage).not.toHaveBeenCalled();

    expect(await submit("refunds", "Within 14 days.", "publish")).toEqual({ status: "published" });
    expect(publishLegalPage).toHaveBeenCalledWith({
      slug: "refunds",
      body: "Within 14 days.",
      actorUserId: "admin-1",
    });
  });

  it("refuses an unknown page, empty text and text that is too long", async () => {
    expect(await submit("imprint", "Text.", "publish")).toMatchObject({ formError: "not_found" });
    expect(await submit("terms", "  \n ", "draft")).toMatchObject({
      fieldErrors: { body: "empty" },
    });
    expect(await submit("terms", "a".repeat(50_001), "draft")).toMatchObject({
      fieldErrors: { body: "too_long" },
    });
    expect(saveLegalPage).not.toHaveBeenCalled();
  });
});
