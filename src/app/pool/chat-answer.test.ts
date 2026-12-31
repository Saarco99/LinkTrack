import { beforeEach, describe, expect, it, vi } from "vitest";

const { findInbox, findPoolListener, readChat, chatFromTrack } = vi.hoisted(() => ({
  findInbox: vi.fn(),
  findPoolListener: vi.fn(),
  readChat: vi.fn(),
  chatFromTrack: vi.fn(),
}));
vi.mock("@/server/auth/session", () => ({ findInbox, findPoolListener }));
vi.mock("@/server/services/pool-chats", () => ({ readChat, chatFromTrack }));

const messages = await import("./inbox/[chatId]/messages/route");
const fromTrack = await import("./tracks/[entryId]/chat/route");

const ID = "7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11";
const BEFORE = "0c7c2d5e-94ab-4f6c-8a55-3f2f0d9b7e21";
const chat = { id: ID, messages: [{ id: BEFORE, text: "Great drop." }] };

// Another person for each test: the limit counts per person.
let person = 0;
let userId = "";
beforeEach(() => {
  vi.resetAllMocks();
  person += 1;
  userId = `person-${person}`;
  findInbox.mockResolvedValue({ user: { id: userId }, workspaceId: "ws-1" });
  findPoolListener.mockResolvedValue({ user: { id: userId } });
});

const ROUTES = [
  {
    name: "a chat",
    read: readChat,
    get: (id = ID, headers = {}, query = "") =>
      messages.GET(new Request(`https://pool.example/pool/inbox/x/messages${query}`, { headers }), {
        params: Promise.resolve({ chatId: id }),
      }),
  },
  {
    name: "the chat about a track",
    read: chatFromTrack,
    get: (id = ID, headers = {}) =>
      fromTrack.GET(new Request("https://pool.example/pool/tracks/x/chat", { headers }), {
        params: Promise.resolve({ entryId: id }),
      }),
  },
];

/** Everything a visitor could compare. */
const seen = async (answer: Response) => ({
  status: answer.status,
  headers: Object.fromEntries(answer.headers),
  body: await answer.text(),
});

describe.each(ROUTES)("$name", ({ read, get }) => {
  it("answers 401 to a visitor without an account, before it reads anything", async () => {
    findInbox.mockResolvedValue(null);
    findPoolListener.mockResolvedValue(null);
    expect(await seen(await get())).toEqual({
      status: 401,
      headers: { "cache-control": "no-store" },
      body: "",
    });
    expect(read).not.toHaveBeenCalled();
  });

  it("answers the same to somebody else's id, one that is nobody's and one that is none", async () => {
    read.mockResolvedValue(null);
    const others = await seen(await get());
    expect(others).toEqual({ status: 404, headers: { "cache-control": "no-store" }, body: "" });
    expect(await seen(await get(BEFORE))).toEqual(others);
    read.mockClear();
    expect(await seen(await get("not-an-id"))).toEqual(others);
    expect(read).not.toHaveBeenCalled();
  });

  it("sends the chat once, and a few bytes while nothing is new", async () => {
    read.mockResolvedValue(chat);
    const first = await get();
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toBe("no-store");
    expect(await first.json()).toEqual(chat);
    const etag = first.headers.get("etag")!;
    const again = await get(ID, { "If-None-Match": etag });
    expect([again.status, await again.text()]).toEqual([304, ""]);
    read.mockResolvedValue({ ...chat, messages: [] });
    expect((await get(ID, { "If-None-Match": etag })).status).toBe(200);
  });

  it("stops somebody who asks far too often", async () => {
    read.mockResolvedValue(chat);
    for (let time = 0; time < 120; time += 1) expect((await get()).status).toBe(200);
    const tooMany = await get();
    expect(tooMany.status).toBe(429);
    expect(Number(tooMany.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});

it("reads a chat as the person who asks, also further back", async () => {
  const [chatRoute] = ROUTES;
  await chatRoute!.get();
  await chatRoute!.get(ID, {}, `?before=${BEFORE}`);
  const who = { userId, workspaceId: "ws-1" };
  expect(readChat.mock.calls).toEqual([
    [who, ID, null],
    [who, ID, BEFORE],
  ]);
  expect((await chatRoute!.get(ID, {}, "?before=1")).status).toBe(404);
  expect(readChat).toHaveBeenCalledTimes(2);
});
