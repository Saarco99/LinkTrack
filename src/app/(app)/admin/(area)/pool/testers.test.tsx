import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "use-intl/core";
import { expect, it, vi } from "vitest";
import messages from "@/i18n/messages/en.json";
import type { PoolTester } from "@/server/repositories/pool-testers";

const { listPoolTesters } = vi.hoisted(() => ({ listPoolTesters: vi.fn() }));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://app.example.com" }) }));
vi.mock("next-intl/server", () => ({
  getTranslations: (namespace: "admin.pool.testers") =>
    Promise.resolve(createTranslator({ locale: "en", messages, namespace })),
}));
vi.mock("@/server/repositories/pool-testers", () => ({ listPoolTesters }));
vi.mock("./actions", () => ({ addTesterAction: vi.fn(), removeTesterAction: vi.fn() }));

const { PoolTesters, Tester } = await import("./testers");

const added: PoolTester = {
  id: "7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11",
  email: "mara@example.com",
  onServer: false,
  userId: null,
  state: "none",
};

const show = (element: React.ReactNode) =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {element}
    </NextIntlClientProvider>,
  );

it("says where the person goes, and that nobody is on the list yet", async () => {
  listPoolTesters.mockResolvedValue([]);
  const html = show(await PoolTesters({ inUse: true, children: null }));
  expect(html).toContain("https://app.example.com/sign-up/listener");
  expect(html).toContain('href="https://app.example.com/pool"');
  expect(html).toContain("Nobody is on the list yet.");
  expect(html).toContain("Add tester");
});

it("adds nobody while the pool is not for testers only", async () => {
  listPoolTesters.mockResolvedValue([]);
  const html = show(await PoolTesters({ inUse: false, children: null }));
  expect(html).toContain("this list changes nothing");
  expect(html).not.toContain("Add tester");
});

it("takes off who was added here, and says what the server keeps", async () => {
  const html = show(await Tester({ tester: added }));
  expect(html).toContain("Take mara@example.com off the list");
  expect(html).toContain("No account yet");
  expect(html).not.toContain("POOL_TESTERS");

  const both = show(await Tester({ tester: { ...added, onServer: true } }));
  expect(both).toContain("Take mara@example.com off the list");
  expect(both).toContain("POOL_TESTERS");

  const onServer = show(await Tester({ tester: { ...added, id: null, onServer: true } }));
  expect(onServer).not.toContain("Take mara@example.com off the list");
  expect(onServer).toContain("POOL_TESTERS");
});
