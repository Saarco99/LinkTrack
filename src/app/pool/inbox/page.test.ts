import { createElement, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { createTranslator } from "use-intl/core";
import { expect, it, vi } from "vitest";
import messages from "@/i18n/messages/en.json";

const { requireInbox } = vi.hoisted(() => ({ requireInbox: vi.fn() }));
vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: "pool.inbox" | "pool.settings" | "pool.browse" | "common") =>
    createTranslator({ locale: "en", messages, namespace }),
}));
vi.mock("@/server/auth/session", () => ({ requireInbox }));
vi.mock("@/server/services/pool-chats", () => ({
  listChats: async () => ({ chats: [], hasMore: false }),
}));
vi.mock("@/server/services/listeners", () => ({ poolIsThereFor: vi.fn() }));
vi.mock("@/server/services/pool-news", () => ({
  countNew: async () => ({ messages: 0, notifications: 0, tracks: 0, at: 1 }),
  inboxEmailIsOn: vi.fn(),
  listNews: vi.fn(),
}));
vi.mock("@/server/services/sent-to-you-list", () => ({ listSentPromos: vi.fn() }));
vi.mock("@/server/services/system-mail", () => ({ systemMailEnabled: () => false }));
vi.mock("@/components/page-title", () => ({ PageTitle: () => null }));
vi.mock("@/components/pixel/page-loading", () => ({
  PageLoading: ({ children }: { children: ReactNode }) => createElement("p", null, children),
}));
vi.mock("@/components/auto-refresh", () => ({ AutoRefresh: () => null }));
vi.mock("@/components/pool/inbox-badge", () => ({ InboxBadge: () => null, NewCount: () => null }));
vi.mock("./email-switch", () => ({ EmailSwitch: () => null }));
vi.mock("./follow-news", () => ({ FollowNews: () => null }));
vi.mock("./news-list", () => ({ NewsList: () => null }));
vi.mock("./refresh-on-return", () => ({ RefreshOnReturn: () => null }));
vi.mock("./sent-list", () => ({ SentList: () => null }));

const { default: InboxPage } = await import("./page");

async function open(listener: object | null, workspaceId: string | null = null): Promise<string> {
  requireInbox.mockResolvedValue({
    user: { id: "mara" },
    workspaceId,
    listener,
    hasChats: true,
    sentToYou: "off",
  });
  const page = await InboxPage({
    params: Promise.resolve({}),
    searchParams: Promise.resolve({}),
  });
  const stream = await renderToReadableStream(page);
  await stream.allReady;
  return new Response(stream).text();
}

it("says how a chat starts to somebody who has tracks to write from, and to nobody else", async () => {
  const press = "on a track in a pool to start a chat";
  const feed = { profile: {}, open: true, inPrivatePools: false };
  const onlyPrivate = { profile: {}, open: false, inPrivatePools: true };
  const none = { profile: {}, open: false, inPrivatePools: false };
  expect(await open(feed)).toContain(press);
  expect(await open(onlyPrivate)).toContain(press);
  expect(await open(onlyPrivate, "ws-1")).toContain(press);
  expect(await open(feed, "ws-1")).toContain("Listeners can write to you");
  for (const html of [await open(none), await open(none, "ws-1"), await open(null, "ws-1")]) {
    expect(html).toContain("No messages yet.");
    expect(html).not.toContain("start a chat");
  }
});
