import { NextIntlClientProvider } from "next-intl";
import { renderToReadableStream } from "react-dom/server";
import { createTranslator } from "use-intl/core";
import { expect, it, vi } from "vitest";
import messages from "@/i18n/messages/en.json";
import type { Tester } from "@/server/repositories/testers";

const { listTesters } = vi.hoisted(() => ({ listTesters: vi.fn() }));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://app.example.com" }) }));
vi.mock("next-intl/server", () => ({
  getTranslations: (namespace: "admin.testers") =>
    Promise.resolve(createTranslator({ locale: "en", messages, namespace })),
}));
vi.mock("@/server/repositories/testers", () => ({ listTesters }));
vi.mock("./actions", () => ({
  addTesterAction: vi.fn(),
  removeTesterAction: vi.fn(),
  setTesterFeatureAction: vi.fn(),
}));

const { TesterCard, TesterList } = await import("./testers");

const added: Tester = {
  id: "7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11",
  email: "mara@example.com",
  onServer: false,
  features: ["pool"],
  userId: null,
  state: "none",
};

const DISABLED = /<button[^>]* disabled=""/g;

/** As a stream, which waits for the cards inside the list. */
async function show(element: React.ReactNode): Promise<string> {
  const stream = await renderToReadableStream(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {element}
    </NextIntlClientProvider>,
  );
  await stream.allReady;
  return new Response(stream).text();
}

it("says where to go for each feature that is being tried, and that nobody is on the list", async () => {
  listTesters.mockResolvedValue([]);
  const both = await show(await TesterList({ inTesting: ["pool", "artistPages"] }));
  expect(both).toContain("https://app.example.com/sign-up/listener");
  expect(both).toContain('href="https://app.example.com/pool"');
  expect(both).toContain('href="https://app.example.com/sign-up/artist"');
  expect(both).toContain('href="https://app.example.com/settings/artist-page"');
  expect(both).toContain("Nobody is on the list yet.");
  expect(both.match(/type="checkbox"[^>]*checked/g)).toHaveLength(2);

  const pages = await show(await TesterList({ inTesting: ["artistPages"] }));
  expect(pages).not.toContain("/sign-up/listener");
  expect(pages).not.toContain("Track pool");
  expect(pages).not.toContain("Sent to you");

  const sentToYou = await show(await TesterList({ inTesting: ["sentToYou"] }));
  expect(sentToYou).toContain('href="https://app.example.com/pool/inbox?show=sent"');
  expect(sentToYou).toContain("they need Pro or Max too");
  expect(sentToYou).not.toContain("Artist page");

  const privatePools = await show(await TesterList({ inTesting: ["privatePools"] }));
  expect(privatePools).toContain('href="https://app.example.com/pool/private"');
  expect(privatePools).toContain("Everybody they invite has to be on this list too");
});

it("adds nobody while nothing is being tried, and still takes addresses off", async () => {
  const onServer = { ...added, id: null, email: "wren@example.com", onServer: true };
  listTesters.mockResolvedValue([added, onServer]);
  const html = await show(await TesterList({ inTesting: [] }));
  expect(html).toContain("this list changes nothing");
  expect(html).not.toContain("Add tester");
  expect(html).not.toContain("aria-pressed");
  expect(html).toContain("Take mara@example.com off the list");
  // Why there is no button to take off the other one.
  expect(html).toContain("POOL_TESTERS");
});

it("shows what somebody tries, and what the server keeps", async () => {
  const inTesting = ["pool", "artistPages"] as const;
  const html = await show(await TesterCard({ tester: added, inTesting }));
  expect(html.match(/aria-pressed="(true|false)"/g)).toEqual([
    'aria-pressed="true"',
    'aria-pressed="false"',
  ]);
  expect(html).toContain("No account yet");
  expect(html).not.toContain("POOL_TESTERS");
  expect(html).not.toMatch(DISABLED);

  const onServer = await show(
    await TesterCard({ tester: { ...added, id: null, onServer: true }, inTesting }),
  );
  expect(onServer).not.toContain("Take mara@example.com off the list");
  expect(onServer).toContain("POOL_TESTERS");
  expect(onServer.match(DISABLED)).toHaveLength(1);
});
