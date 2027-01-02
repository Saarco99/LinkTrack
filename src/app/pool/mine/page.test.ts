import { createElement, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { createTranslator } from "use-intl/core";
import { beforeEach, expect, it, vi } from "vitest";
import messages from "@/i18n/messages/en.json";

const { requireListener, hasHistory } = vi.hoisted(() => ({
  requireListener: vi.fn(),
  hasHistory: vi.fn(),
}));
vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: "pool.mine" | "common") =>
    createTranslator({ locale: "en", messages, namespace }),
  getFormatter: vi.fn(),
}));
vi.mock("@/components/page-title", () => ({ PageTitle: () => null }));
vi.mock("@/components/list-pager", () => ({ ListPager: () => null }));
vi.mock("@/server/auth/session", () => ({ requireListener }));
vi.mock("@/server/services/pool-history", () => ({
  HISTORY_READ: 500,
  hasHistory,
  myTracks: async () => ({ tracks: [], inList: 0, window: { total: 0, page: 1 }, isCut: false }),
}));
vi.mock("../actions", () => ({
  clearHistoryAction: vi.fn(),
  stopKeepingAction: vi.fn(),
  takeBackLikesAction: vi.fn(),
}));
vi.mock("../own-list", () => ({
  OwnList: ({ children }: { children: ReactNode }) => createElement("section", null, children),
  TakeBack: () => null,
}));

const { default: MyTracksPage } = await import("./page");

async function open(): Promise<string> {
  const page = await MyTracksPage({
    params: Promise.resolve({}),
    searchParams: Promise.resolve({}),
  });
  return new Response(await renderToReadableStream(page)).text();
}

const listener = { user: { id: "mara" }, profile: { publicName: "Mara" }, open: true };
beforeEach(() => {
  requireListener.mockResolvedValue({ ...listener, inPrivatePools: true });
});

it("says that clearing the history leaves what somebody played in private pools", async () => {
  const told = "What you play in private pools is not part of it";
  for (const has of [true, false]) {
    hasHistory.mockResolvedValue(has);
    expect(await open()).toContain(told);
  }
  // Nobody reads of private pools who has none.
  requireListener.mockResolvedValue({ ...listener, inPrivatePools: false });
  expect(await open()).not.toContain(told);
});
