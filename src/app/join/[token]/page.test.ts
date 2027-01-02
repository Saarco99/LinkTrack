import { NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { createTranslator } from "use-intl/core";
import { beforeEach, expect, it, vi } from "vitest";
import messages from "@/i18n/messages/en.json";

const { settings, findInvited, readInvitation } = vi.hoisted(() => ({
  settings: { PRIVATE_POOLS: "open", SUPPORT_EMAIL: "help@example.com" as string | undefined },
  findInvited: vi.fn(),
  readInvitation: vi.fn(),
}));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: "join") =>
    createTranslator({ locale: "en", messages, namespace }),
}));
vi.mock("@/lib/env", () => ({ env: () => settings }));
vi.mock("@/server/auth/session", () => ({ findInvited }));
vi.mock("@/server/repositories/private-pool-access", () => ({
  findPrivatePool: async () => null,
  privatePoolsAreOff: () => false,
}));
vi.mock("@/server/services/private-pools", () => ({ readInvitation }));
vi.mock("@/components/auth/sign-out-button", () => ({
  SignOutButton: ({ to, children }: { to: string; children: ReactNode }) =>
    createElement("button", { "data-to": to }, children),
}));
vi.mock("./actions", () => ({ joinAction: vi.fn(), keepInvitationAction: vi.fn() }));

const { default: JoinPage } = await import("./page");

const TOKEN = "AAAAAAAAAAAAAAAAAAAAAA";
const visitor = (emailVerified = true, inPrivatePools = false) => ({
  user: { id: "mara", name: "Mara", email: "mara@example.com", emailVerified },
  profile: { publicName: "Mara" },
  inPrivatePools,
});

async function open(): Promise<string> {
  const page = await JoinPage({
    params: Promise.resolve({ token: TOKEN }),
    searchParams: Promise.resolve({}),
  });
  const stream = await renderToReadableStream(
    NextIntlClientProvider({ locale: "en", messages, timeZone: "UTC", children: page }),
  );
  return new Response(stream).text();
}

beforeEach(() => {
  settings.PRIVATE_POOLS = "open";
  settings.SUPPORT_EMAIL = "help@example.com";
  findInvited.mockResolvedValue(visitor());
  readInvitation.mockResolvedValue({
    poolId: "pool-1",
    poolName: "Night Crew",
    inviter: "Nova",
    people: 2,
    tracks: 0,
  });
});

it("names who invites, apart from the words around it", async () => {
  findInvited.mockResolvedValue(visitor(true, true));
  const html = await open();
  expect(html).toContain("<bdi>Nova</bdi> invites you to");
  expect(html).toContain("Join the pool");
});

it("speaks of the list only while private pools are tried out", async () => {
  settings.PRIVATE_POOLS = "testers";
  const html = await open();
  expect(html).toContain("mara@example.com, is not on the list");
  // Back to this invitation, which another account can use.
  expect(html).toContain(`<button data-to="/join/${TOKEN}">Sign out</button>`);
  expect(html).not.toContain("Join the pool");
});

it("tells an account that is blocked whom to ask, and not to come with another one", async () => {
  const html = await open();
  expect(html).toContain("You cannot join");
  expect(html).toContain("Write to help@example.com.");
  expect(html).not.toMatch(/on the list|another address|Sign out/);

  settings.SUPPORT_EMAIL = undefined;
  expect(await open()).not.toContain("Write to");
});

it("tells an account without a confirmed address how to confirm it", async () => {
  for (const mode of ["open", "testers"]) {
    settings.PRIVATE_POOLS = mode;
    findInvited.mockResolvedValue(visitor(false));
    const html = await open();
    expect(html, mode).toContain("mara@example.com, is not confirmed yet");
    expect(html, mode).toContain("Sign out</button>");
    expect(html, mode).not.toContain("on the list");
  }
});
