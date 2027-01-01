import { beforeEach, describe, expect, it, vi } from "vitest";
import { logger } from "@/lib/logger";
import { MESSAGE_MAX } from "@/server/domain/pool-chat";

const { findInbox, chats, news, reportMessage, sendPoolEmails, submitRating, refresh } = vi.hoisted(
  () => ({
    findInbox: vi.fn(),
    chats: {
      answerDownload: vi.fn(),
      blockChat: vi.fn(),
      markChatRead: vi.fn(),
      readChat: vi.fn(),
      saveAsContact: vi.fn(),
      sendMessage: vi.fn(),
      shareEmail: vi.fn(),
    },
    news: { countNew: vi.fn(), markNewsRead: vi.fn(), setInboxEmail: vi.fn() },
    reportMessage: vi.fn(),
    sendPoolEmails: vi.fn(),
    submitRating: vi.fn(),
    refresh: vi.fn(),
  }),
);
vi.mock("next/server", () => ({ after: (task: () => unknown) => task() }));
vi.mock("@/server/auth/session", () => ({ findInbox }));
vi.mock("@/server/services/pool-chats", () => chats);
vi.mock("@/server/services/pool-news", () => news);
vi.mock("@/server/services/pool-message-reports", () => ({ reportMessage }));
vi.mock("next/cache", () => ({ refresh }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/server/services/listening", () => ({ submitRating }));
vi.mock("@/server/services/pool-emails", () => ({ sendPoolEmails }));

const actions = await import("./actions");

const ID = "7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11";
const OTHER = "0c7c2d5e-94ab-4f6c-8a55-3f2f0d9b7e21";
const SENT = "5b1f0c8a-3d7e-4a52-b6c4-9e2d7a1f4c30";
const who = { userId: "mara", workspaceId: "ws-1" };
const chat = { id: ID, side: "listener" };
const count = { messages: 2, notifications: 1, at: 1 };
const idle = { status: "idle" } as const;
const KEY = `~${ID}`;
const unrated = { status: "idle", rating: null } as const;

function rating(value: string): FormData {
  const formData = new FormData();
  formData.set("key", KEY);
  formData.set("rating", value);
  formData.set("sid", "visit");
  return formData;
}

function report(reason: string, words = ""): FormData {
  const formData = new FormData();
  formData.set("reason", reason);
  formData.set("words", words);
  return formData;
}

const services = [
  ...Object.values(chats),
  ...Object.values(news),
  reportMessage,
  sendPoolEmails,
  submitRating,
] as const;
const expectNothing = () => {
  for (const service of services) expect(service).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.resetAllMocks();
  const owner = { user: { id: "mara" }, workspaceId: "ws-1", listener: null };
  findInbox.mockResolvedValue(owner);
  chats.sendMessage.mockResolvedValue({ ok: true, chatId: ID });
  chats.readChat.mockResolvedValue(chat);
  chats.shareEmail.mockResolvedValue(true);
  chats.blockChat.mockResolvedValue(true);
  chats.saveAsContact.mockResolvedValue("contact-1");
  news.countNew.mockResolvedValue(count);
});

it("does nothing for a signed-out visitor, or an account without an inbox", async () => {
  findInbox.mockResolvedValue(null);
  const text = "Great drop.";
  expect(await actions.sendMessageAction({ id: SENT, chatId: ID, entryId: null, text })).toEqual({
    ok: false,
    code: "signed_out",
  });
  expect(await actions.readChatAction(ID, OTHER)).toBeNull();
  expect(await actions.readNewsAction(ID)).toBeNull();
  expect(await actions.shareEmailAction(ID, true)).toBeNull();
  expect(await actions.blockChatAction(ID, true)).toBeNull();
  expect(await actions.saveContactAction(ID)).toBeNull();
  expect(await actions.answerDownloadAction(SENT, true)).toBeNull();
  expect(await actions.reportMessageAction(ID, idle, report("illegal"))).toMatchObject({
    problem: "gone",
  });
  expect(await actions.setInboxEmailAction(true)).toBeNull();
  expect(await actions.rateSentPromoAction(unrated, rating("4"))).toEqual({
    status: "error",
    rating: null,
  });
  expectNothing();
});

describe("1 to 5 for a promo", () => {
  it("saves it with the visit, and shows it in the list", async () => {
    submitRating.mockResolvedValue({ ok: true, created: true });
    expect(await actions.rateSentPromoAction(unrated, rating("4"))).toEqual({
      status: "saved",
      rating: 4,
    });
    expect(submitRating).toHaveBeenCalledWith({
      token: KEY,
      rating: 4,
      signedSessionId: "visit",
      headers: expect.any(Headers),
    });
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("keeps the answer from before when nothing was saved", async () => {
    const before = { status: "saved", rating: 2 } as const;
    submitRating.mockResolvedValue({ ok: false, error: "unavailable" });
    const refused = { status: "error", rating: 2 };
    expect(await actions.rateSentPromoAction(before, rating("4"))).toEqual(refused);
    expect(refresh).not.toHaveBeenCalled();
    submitRating.mockClear();
    for (const bad of ["0", "6", "4.5", "", "4 or 1=1"]) {
      expect(await actions.rateSentPromoAction(before, rating(bad))).toEqual(refused);
    }
    expect(submitRating).not.toHaveBeenCalled();
  });
});

it("does nothing with an id that is none, and never asks the database for it", async () => {
  const bad = "' or true --";
  const text = "Great drop.";
  for (const input of [
    { id: SENT, chatId: bad, entryId: null, text },
    { id: SENT, chatId: null, entryId: bad, text },
    { id: SENT, chatId: null, entryId: null, text },
    { id: SENT, chatId: null, entryId: null, placeId: bad, text },
    { id: SENT, chatId: null, entryId: OTHER, placeId: OTHER, text },
    { id: bad, chatId: ID, entryId: null, text },
  ]) {
    expect(await actions.sendMessageAction(input)).toEqual({ ok: false, code: "gone" });
  }
  expect(await actions.readChatAction(bad, ID)).toBeNull();
  expect(await actions.readChatAction(ID, bad)).toBeNull();
  expect(await actions.readNewsAction(bad)).toBeNull();
  expect(await actions.shareEmailAction(bad, true)).toBeNull();
  expect(await actions.blockChatAction(bad, true)).toBeNull();
  // @ts-expect-error A Server Action gets whatever a browser sends.
  expect(await actions.blockChatAction(ID, "yes")).toBeNull();
  expect(await actions.saveContactAction(bad)).toBeNull();
  expect(await actions.answerDownloadAction(bad, true)).toBeNull();
  // @ts-expect-error As above.
  expect(await actions.answerDownloadAction(SENT, "yes")).toBeNull();
  expect(await actions.reportMessageAction(bad, idle, report("illegal"))).toMatchObject({
    problem: "gone",
  });
  // @ts-expect-error As above.
  expect(await actions.setInboxEmailAction("yes")).toBeNull();
  expectNothing();
});

it("answers a question for a download, and gives the chat as it is now", async () => {
  chats.answerDownload.mockResolvedValue(ID);
  expect(await actions.answerDownloadAction(SENT, true)).toEqual(chat);
  expect(chats.answerDownload).toHaveBeenCalledExactlyOnceWith(who, {
    messageId: SENT,
    allow: true,
  });
  expect(chats.readChat).toHaveBeenCalledExactlyOnceWith(who, ID);
  // Somebody else's question, or one for a track that left.
  chats.answerDownload.mockResolvedValue(null);
  expect(await actions.answerDownloadAction(SENT, false)).toBeNull();
  expect(chats.readChat).toHaveBeenCalledOnce();
});

describe("sending", () => {
  it("says who asks, and answers with the chat as it is now", async () => {
    expect(
      await actions.sendMessageAction({
        id: SENT,
        chatId: null,
        entryId: OTHER,
        text: " Great\r\ndrop. ",
      }),
    ).toEqual({ ok: true, chat });
    expect(chats.sendMessage).toHaveBeenCalledWith(who, {
      id: SENT,
      chatId: null,
      entryId: OTHER,
      text: "Great\ndrop.",
    });
    expect(chats.readChat).toHaveBeenCalledWith(who, ID);
  });

  it("starts from a track in a private pool, too", async () => {
    const from = { id: SENT, chatId: null, entryId: null, placeId: OTHER, text: "Hi" };
    expect(await actions.sendMessageAction(from)).toEqual({ ok: true, chat });
    expect(chats.sendMessage).toHaveBeenCalledWith(who, from);
  });

  it("refuses nothing, too much, and what the rules refuse", async () => {
    const send = (text: string) =>
      actions.sendMessageAction({ id: SENT, chatId: ID, entryId: null, text });
    expect(await send("  \n ")).toEqual({ ok: false, code: "empty" });
    expect(await send("a".repeat(MESSAGE_MAX + 1))).toEqual({ ok: false, code: "too_long" });
    expect(chats.sendMessage).not.toHaveBeenCalled();
    chats.sendMessage.mockResolvedValue({ ok: false, code: "wait" });
    expect(await send("A fourth one.")).toEqual({ ok: false, code: "wait" });
    expect(chats.readChat).not.toHaveBeenCalled();
  });

  it("keeps the words out of the log when the database refuses them", async () => {
    const log = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    chats.sendMessage.mockRejectedValue(new Error("Failed query, params: A secret."));
    expect(
      await actions.sendMessageAction({ id: SENT, chatId: ID, entryId: null, text: "A secret." }),
    ).toEqual({ ok: false, code: "failed" });
    chats.saveAsContact.mockRejectedValue(new Error("Failed query, params: mara@example.com"));
    expect(await actions.saveContactAction(ID)).toBeNull();
    reportMessage.mockRejectedValue(new Error("Failed query, params: A secret."));
    expect(await actions.reportMessageAction(ID, idle, report("illegal"))).toMatchObject({
      problem: "failed",
      values: { reason: "illegal" },
    });
    expect(log).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/secret|example\.com/);
  });
});

it("marks as read, and answers what is new now", async () => {
  expect(await actions.readChatAction(ID, OTHER)).toEqual(count);
  expect(chats.markChatRead).toHaveBeenCalledWith(who, { chatId: ID, messageId: OTHER });
  expect(await actions.readNewsAction(OTHER)).toEqual(count);
  expect(news.markNewsRead).toHaveBeenCalledWith("mara", OTHER);
  expect(news.countNew).toHaveBeenLastCalledWith(who);
});

it("shows the chat again after a change, and nothing when it was not theirs to change", async () => {
  expect(await actions.shareEmailAction(ID, true)).toEqual(chat);
  expect(chats.shareEmail).toHaveBeenCalledWith({ userId: "mara", chatId: ID, on: true });
  expect(await actions.blockChatAction(ID, true)).toEqual(chat);
  expect(chats.blockChat).toHaveBeenCalledWith(who, { chatId: ID, on: true });
  expect(await actions.saveContactAction(ID)).toEqual(chat);
  chats.readChat.mockClear();
  chats.shareEmail.mockResolvedValue(false);
  chats.blockChat.mockResolvedValue(false);
  chats.saveAsContact.mockResolvedValue(null);
  expect(await actions.shareEmailAction(ID, true)).toBeNull();
  expect(await actions.blockChatAction(ID, false)).toBeNull();
  expect(await actions.saveContactAction(ID)).toBeNull();
  expect(chats.readChat).not.toHaveBeenCalled();
});

it("says that a change worked when nothing is left of the chat after it", async () => {
  // It held only a shared address.
  chats.readChat.mockResolvedValue(null);
  expect(await actions.shareEmailAction(ID, false)).toBe("gone");
  expect(await actions.blockChatAction(ID, false)).toBe("gone");
});

it("stops a program that presses without end", async () => {
  const owner = { user: { id: "a-program" }, workspaceId: null, listener: null };
  findInbox.mockResolvedValue(owner);
  for (let time = 0; time < 120; time += 1) await actions.readChatAction(ID, OTHER);
  expect(chats.markChatRead).toHaveBeenCalledTimes(120);
  vi.clearAllMocks();
  expect(await actions.readChatAction(ID, OTHER)).toBeNull();
  expect(await actions.readNewsAction(ID)).toBeNull();
  expect(await actions.shareEmailAction(ID, true)).toBeNull();
  expect(await actions.blockChatAction(ID, true)).toBeNull();
  expect(await actions.saveContactAction(ID)).toBeNull();
  expect(await actions.setInboxEmailAction(true)).toBeNull();
  expectNothing();
});

describe("reporting a message", () => {
  const reporter = { address: "mara@example.com", name: "Mara" };
  const admin = { address: "admin@example.com", name: "Admin" };

  it("tells the reporter and the admins, without a word of it", async () => {
    reportMessage.mockResolvedValue({ ok: true, reporter, admins: [admin] });
    expect(await actions.reportMessageAction(ID, idle, report("misleading"))).toEqual({
      status: "sent",
    });
    expect(reportMessage).toHaveBeenCalledWith(
      who,
      expect.objectContaining({ messageId: ID, reason: "misleading" }),
    );
    await vi.waitFor(() => expect(sendPoolEmails).toHaveBeenCalledTimes(2));
    expect(sendPoolEmails.mock.calls).toEqual([
      [[reporter], { kind: "messageReported" }],
      [[admin], { kind: "newMessageReport" }],
    ]);
  });

  it("needs a reason, and passes on why it did not work", async () => {
    expect(await actions.reportMessageAction(ID, idle, report("other"))).toMatchObject({
      problem: null,
      values: { reason: "other" },
      fieldErrors: { words: "required" },
    });
    expect(reportMessage).not.toHaveBeenCalled();
    for (const code of ["gone", "already", "too_many"]) {
      reportMessage.mockResolvedValue({ ok: false, code });
      expect(await actions.reportMessageAction(ID, idle, report("illegal"))).toMatchObject({
        problem: code,
      });
    }
    expect(sendPoolEmails).not.toHaveBeenCalled();
  });
});

it("turns the daily email on and off for the person who asks", async () => {
  expect(await actions.setInboxEmailAction(false)).toBe(false);
  expect(await actions.setInboxEmailAction(true)).toBe(true);
  expect(news.setInboxEmail.mock.calls).toEqual([
    ["mara", false],
    ["mara", true],
  ]);
});
