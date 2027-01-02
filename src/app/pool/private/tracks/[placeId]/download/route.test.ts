import { beforeEach, expect, it, vi } from "vitest";

const { findPrivatePools, startPrivateDownload, sendPrivateDownload, readCopyProgress } =
  vi.hoisted(() => ({
    readCopyProgress: vi.fn(),
    findPrivatePools: vi.fn(),
    startPrivateDownload: vi.fn(),
    sendPrivateDownload: vi.fn(),
  }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://pool.example.com" }) }));
vi.mock("@/server/auth/session", () => ({ findPrivatePools }));
vi.mock("@/server/services/private-pool-downloads", () => ({
  startPrivateDownload,
  sendPrivateDownload,
}));
vi.mock("@/server/services/listening-media", () => ({
  unavailableResponse: () => new Response("gone", { status: 404 }),
  notPreparedResponse: () => new Response("later", { status: 503 }),
}));

vi.mock("@/server/services/listener-copies", () => ({ readCopyProgress }));

const { GET, POST } = await import("./route");
const progress = await import("./progress/route");

const ID = "7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11";
const OURS = "https://pool.example.com";
const address = `${OURS}/pool/private/tracks/${ID}/download`;
const at = (placeId = ID) => ({ params: Promise.resolve({ placeId }) });
const press = (origin: string | null = OURS) =>
  new Request(address, { method: "POST", headers: origin === null ? {} : { origin } });

beforeEach(() => {
  vi.resetAllMocks();
  findPrivatePools.mockResolvedValue({ user: { id: "mara" } });
  startPrivateDownload.mockResolvedValue({ ok: true, location: "/file" });
});

it("gives somebody the address of their copy, and stores it nowhere", async () => {
  const response = await POST(press(), at());
  expect(await response.json()).toEqual({ location: "/file" });
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(startPrivateDownload).toHaveBeenCalledExactlyOnceWith({
    userId: "mara",
    placeId: ID,
    signal: expect.any(AbortSignal),
  });
});

it("starts nothing for another site, somebody without private pools or a bad id, and answers the same to all", async () => {
  const refused = [
    await POST(press("https://elsewhere.example.com"), at()),
    await POST(press(null), at()),
    await POST(press(), at("not-an-id")),
  ];
  findPrivatePools.mockResolvedValue(null);
  refused.push(await POST(press(), at()), await GET(new Request(address), at()));
  expect(startPrivateDownload).not.toHaveBeenCalled();
  expect(sendPrivateDownload).not.toHaveBeenCalled();
  findPrivatePools.mockResolvedValue({ user: { id: "mara" } });
  startPrivateDownload.mockResolvedValue({ ok: false, reason: "unavailable" });
  refused.push(await POST(press(), at()));
  expect(refused.map(({ status }) => status)).toEqual(refused.map(() => 404));
});

it("says when a copy could not be made", async () => {
  startPrivateDownload.mockResolvedValue({ ok: false, reason: "not_prepared" });
  expect((await POST(press(), at())).status).toBe(503);
});

it("passes the signed address and a resumed part on", async () => {
  sendPrivateDownload.mockResolvedValue(new Response("file"));
  const request = new Request(`${address}?expires=1&signature=abc`, {
    headers: { range: "bytes=5-" },
  });
  expect(await (await GET(request, at())).text()).toBe("file");
  expect(sendPrivateDownload).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      userId: "mara",
      placeId: ID,
      expires: "1",
      signature: "abc",
      range: "bytes=5-",
    }),
  );
});

it("says how far a copy is to whoever waits for it, and nothing to somebody without private pools", async () => {
  readCopyProgress.mockReturnValue({ percent: 40 });
  const asked = await progress.GET(new Request(`${address}/progress`), at());
  expect(await asked.json()).toEqual({ percent: 40 });
  expect(asked.headers.get("cache-control")).toBe("no-store");
  expect(readCopyProgress).toHaveBeenCalledExactlyOnceWith("mara", ID);
  findPrivatePools.mockResolvedValue(null);
  expect((await progress.GET(new Request(`${address}/progress`), at())).status).toBe(401);
  expect(readCopyProgress).toHaveBeenCalledOnce();
});
