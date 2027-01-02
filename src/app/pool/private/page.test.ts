import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { createTranslator } from "use-intl/core";
import { expect, it, vi } from "vitest";
import messages from "@/i18n/messages/en.json";

vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: "pool.private") =>
    createTranslator({ locale: "en", messages, namespace }),
}));
vi.mock("@/server/auth/session", () => ({
  requirePrivatePools: async () => ({ user: { id: "mara" }, membership: null }),
}));
vi.mock("@/server/services/private-pools", () => ({
  myPrivatePools: async () =>
    [
      { id: "crew", name: "Night Crew", newTracks: 2 },
      { id: "label", name: "Label", newTracks: 0 },
    ].map((pool) => ({ ...pool, role: "member", people: 3, tracks: 4 })),
}));
vi.mock("@/components/page-title", () => ({ PageTitle: () => null }));
vi.mock("@/components/pool/inbox-badge", () => ({
  NewCount: ({ value }: { value: number }) => createElement("b", null, `${value} new`),
}));
vi.mock("../inbox/refresh-on-return", () => ({
  RefreshOnReturn: () => createElement("i", null, "reads itself again"),
}));

const { default: PrivatePoolsPage } = await import("./page");

it("has the number of new tracks at each pool, and reads it again on the way back from one", async () => {
  const page = await PrivatePoolsPage({
    params: Promise.resolve({}),
    searchParams: Promise.resolve({}),
  });
  const html = await new Response(await renderToReadableStream(page)).text();
  expect(html).toMatch(/Night Crew.*<b>2 new<\/b>.*Label.*<b>0 new<\/b>/);
  expect(html).toContain("reads itself again");
});
