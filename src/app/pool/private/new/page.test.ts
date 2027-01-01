import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { createTranslator } from "use-intl/core";
import { expect, it, vi } from "vitest";
import messages from "@/i18n/messages/en.json";

const { roomForPools } = vi.hoisted(() => ({ roomForPools: vi.fn() }));
vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: "pool.private") =>
    createTranslator({ locale: "en", messages, namespace }),
}));
vi.mock("@/components/needs-plan-box", () => ({ NeedsPlanBox: () => null }));
vi.mock("@/components/page-title", () => ({ PageTitle: () => null }));
vi.mock("@/server/auth/session", () => ({
  requirePrivatePools: async () => ({ membership: { workspaceId: "ws-1" } }),
}));
vi.mock("@/server/services/plan-names", () => ({ planNames: vi.fn() }));
vi.mock("@/server/services/licence", () => ({ isPersonalCopy: vi.fn() }));
vi.mock("@/server/services/private-pools", () => ({ roomForPools }));
vi.mock("../actions", () => ({ makePoolAction: vi.fn() }));
vi.mock("../pool-form", () => ({ PoolForm: () => createElement("form") }));

const { default: NewPrivatePoolPage } = await import("./page");

async function withPools(made: number, pools: number): Promise<string> {
  roomForPools.mockResolvedValue({ made, limits: { pools, people: 50 } });
  const stream = await renderToReadableStream(await NewPrivatePoolPage());
  return new Response(stream).text();
}

it("says how many to close: one for a full plan, and more for a smaller plan", async () => {
  expect(await withPools(1, 1)).toContain("as many as your plan has. Close one");
  const more = await withPools(5, 1);
  expect(more).toContain("You have 5 private pools, and your plan has room for 1.");
  expect(more).toContain("close 5 of them");
  expect(await withPools(6, 5)).toContain("close 2 of them");
  for (const html of [await withPools(1, 1), more]) expect(html).not.toContain("<form");
  expect(await withPools(4, 5)).toContain("<form");
});

it("says what others learn about whoever makes a pool, who opens no invitation that does", async () => {
  const html = await withPools(0, 1);
  const learns = html.indexOf("The artist of each track sees how far you listened.");
  expect(learns).toBeGreaterThan(-1);
  expect(learns).toBeLessThan(html.indexOf("<form"));
});
