import { beforeEach, expect, it, vi } from "vitest";

const { findPoolListener, startPoolDownload, sendPoolDownload } = vi.hoisted(() => ({
  findPoolListener: vi.fn(),
  startPoolDownload: vi.fn(),
  sendPoolDownload: vi.fn(),
}));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://pool.example.com" }) }));
vi.mock("@/server/auth/session", () => ({ findPoolListener }));
vi.mock("@/server/services/pool-downloads", () => ({ startPoolDownload, sendPoolDownload }));
vi.mock("@/server/services/listening-media", () => ({
  unavailableResponse: () => new Response("gone", { status: 404 }),
  notPreparedResponse: () => new Response("later", { status: 503 }),
}));

const { GET, POST } = await import("./route");

const ID = "7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11";
const OURS = "https://pool.example.com";
const address = `${OURS}/pool/tracks/${ID}/download`;
const at = (entryId = ID) => ({ params: Promise.resolve({ entryId }) });
const press = (origin: string | null = OURS) =>
  new Request(address, { method: "POST", headers: origin === null ? {} : { origin } });

beforeEach(() => {
  vi.resetAllMocks();
  findPoolListener.mockResolvedValue({ user: { id: "mara" } });
  startPoolDownload.mockResolvedValue({ ok: true, location: "/file" });
});

it("gives a listener the address of their copy, and stores it nowhere", async () => {
  const response = await POST(press(), at());
  expect(await response.json()).toEqual({ location: "/file" });
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(startPoolDownload).toHaveBeenCalledExactlyOnceWith({
    userId: "mara",
    entryId: ID,
    signal: expect.any(AbortSignal),
  });
});

it("starts nothing for another site, a visitor or a bad id, and answers the same to all", async () => {
  const refused = [
    await POST(press("https://elsewhere.example.com"), at()),
    await POST(press(null), at()),
    await POST(press(), at("not-an-id")),
  ];
  findPoolListener.mockResolvedValue(null);
  refused.push(await POST(press(), at()), await GET(new Request(address), at()));
  expect(startPoolDownload).not.toHaveBeenCalled();
  expect(sendPoolDownload).not.toHaveBeenCalled();
  findPoolListener.mockResolvedValue({ user: { id: "mara" } });
  startPoolDownload.mockResolvedValue({ ok: false, reason: "unavailable" });
  refused.push(await POST(press(), at()));
  expect(refused.map(({ status }) => status)).toEqual(refused.map(() => 404));
});

it("says when a copy could not be made", async () => {
  startPoolDownload.mockResolvedValue({ ok: false, reason: "not_prepared" });
  expect((await POST(press(), at())).status).toBe(503);
});

it("passes the signed address and a resumed part on", async () => {
  sendPoolDownload.mockResolvedValue(new Response("file"));
  const request = new Request(`${address}?expires=1&signature=abc`, {
    headers: { range: "bytes=5-" },
  });
  expect(await (await GET(request, at())).text()).toBe("file");
  expect(sendPoolDownload).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      userId: "mara",
      entryId: ID,
      expires: "1",
      signature: "abc",
      range: "bytes=5-",
    }),
  );
});
