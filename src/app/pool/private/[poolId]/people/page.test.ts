import { createElement, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { createTranslator } from "use-intl/core";
import { beforeEach, expect, it, vi } from "vitest";
import messages from "@/i18n/messages/en.json";

const { listPeople, privatePoolDesk } = vi.hoisted(() => ({
  listPeople: vi.fn(),
  privatePoolDesk: vi.fn(),
}));
vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: "pool.private") =>
    createTranslator({ locale: "en", messages, namespace }),
}));
vi.mock("@/server/auth/session", () => ({
  requirePrivatePools: async () => ({ user: { id: "nova" } }),
}));
vi.mock("@/server/services/private-pools", () => ({ listPeople, privatePoolDesk }));
vi.mock("@/components/device-time", () => ({
  DeviceTime: () => createElement("time", null, "some day"),
}));
vi.mock("../../actions", () =>
  Object.fromEntries(
    ["inviteAction", "leaveAction", "setManagerAction", "takeBackAction", "takeOutAction"].map(
      (name) => [name, vi.fn()],
    ),
  ),
);
vi.mock("../../pool-head", () => ({ PoolHead: () => null }));
vi.mock("../../pool-of", () => ({
  poolOf: async () => ({ id: "pool-1", role: "maker", adders: "everybody" }),
}));
vi.mock("./invite-form", () => ({
  InviteForm: ({ full }: { full: string | null }) => createElement("p", null, full),
}));
// What a press says stands in the page here at once.
vi.mock("../../../own-list", () => ({
  OwnList: ({ children }: { children: ReactNode }) => createElement("section", null, children),
  TakeBack: ({ done }: { done: string }) => createElement("p", null, done),
}));

const { default: PeoplePage } = await import("./page");

const person = (userId: string, name: string, role: string) => ({
  userId,
  name,
  work: "dj",
  role,
  joinedAt: new Date(),
  cameWith: null,
});
const link = (inviterId: string) => ({
  id: `from-${inviterId}-${Math.random()}`,
  forWhom: null,
  inviterId,
  inviter: inviterId,
  createdAt: new Date(),
  expiresAt: new Date(),
});
const desk = { open: [] as ReturnType<typeof link>[], people: 3, rests: false, room: 50 };

async function open(): Promise<string> {
  const page = await PeoplePage({
    params: Promise.resolve({ poolId: "pool-1" }),
    searchParams: Promise.resolve({}),
  });
  const html = await new Response(await renderToReadableStream(page)).text();
  // React marks where one text ends and the next begins.
  return html.replaceAll("<!-- -->", "");
}

beforeEach(() => {
  listPeople.mockResolvedValue([
    person("nova", "Nova", "maker"),
    person("mara", "Mara", "manager"),
    person("ines", "Ines", "member"),
  ]);
});

it("counts the links that are still open when somebody is out, without their own", async () => {
  privatePoolDesk.mockResolvedValue({ ...desk, open: [link("nova"), link("mara")] });
  const html = await open();
  expect(html).toContain("Mara is out and hears nothing any more. 1 invitation is still open");
  expect(html).toContain("Ines is out and hears nothing any more. 2 invitations are still open");

  privatePoolDesk.mockResolvedValue({ ...desk, open: [link("mara")] });
  expect(await open()).toContain("<p>Mara is out and hears nothing any more.</p>");
});

it("gives no day for a link that waits while the pool rests", async () => {
  const withLink = { ...desk, open: [link("nova")] };
  privatePoolDesk.mockResolvedValue(withLink);
  expect(await open()).toContain("The link works until <time>");
  privatePoolDesk.mockResolvedValue({ ...withLink, rests: true });
  const html = await open();
  expect(html).toContain("The link waits");
  expect(html).not.toContain("<time>");
});

it("says so when more people are in than the plan has room for", async () => {
  privatePoolDesk.mockResolvedValue(desk);
  expect(await open()).toContain("3 of 50 people are in.");
  privatePoolDesk.mockResolvedValue({ ...desk, people: 120 });
  expect(await open()).toContain("120 people are in, and the plan has room for 50.");
});
