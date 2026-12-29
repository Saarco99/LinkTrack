import { beforeEach, expect, it, vi } from "vitest";

const { requireMember, reportComment, sendPoolEmails } = vi.hoisted(() => ({
  requireMember: vi.fn(),
  reportComment: vi.fn(),
  sendPoolEmails: vi.fn(),
}));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/server", () => ({ after: (task: () => unknown) => task() }));
vi.mock("@/server/auth/session", () => ({ requireMember }));
vi.mock("@/server/services/listeners", () => ({ poolIsThereFor: () => true }));
vi.mock("@/server/services/pool", () => ({ putInPool: vi.fn(), takeOutOfPool: vi.fn() }));
vi.mock("@/server/services/pool-comment-reports", () => ({ reportComment }));
vi.mock("@/server/services/pool-emails", () => ({ sendPoolEmails }));

const { reportCommentAction } = await import("./pool-actions");

const ID = "7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11";
const idle = { status: "idle" } as const;
const reporter = { address: "nova@example.com", name: "Nova" };
const admin = { address: "admin@example.com", name: "Admin" };

function form(reason: string, words = ""): FormData {
  const formData = new FormData();
  formData.set("reason", reason);
  formData.set("words", words);
  return formData;
}

beforeEach(() => {
  vi.resetAllMocks();
  requireMember.mockResolvedValue({ user: { id: "nova" }, membership: { workspaceId: "ws-1" } });
});

it("reports a comment of the own workspace, and tells the reporter and the admins", async () => {
  reportComment.mockResolvedValue({ ok: true, track: "Night Drive", reporter, admins: [admin] });
  expect(await reportCommentAction(ID, idle, form("misleading"))).toEqual({ status: "sent" });
  expect(reportComment).toHaveBeenCalledWith(
    expect.objectContaining({
      workspaceId: "ws-1",
      userId: "nova",
      noteId: ID,
      reason: "misleading",
    }),
  );
  await vi.waitFor(() => expect(sendPoolEmails).toHaveBeenCalledTimes(2));
  expect(sendPoolEmails.mock.calls).toEqual([
    [[reporter], { kind: "commentReported", track: "Night Drive" }],
    [[admin], { kind: "newCommentReport", track: "Night Drive" }],
  ]);
});

it("needs a reason, and says when the comment is gone", async () => {
  expect(await reportCommentAction(ID, idle, form("other"))).toMatchObject({
    status: "error",
    problem: null,
    values: { reason: "other" },
    fieldErrors: { words: "required" },
  });
  expect(await reportCommentAction("not-an-id", idle, form("illegal"))).toMatchObject({
    problem: "gone",
  });
  expect(reportComment).not.toHaveBeenCalled();
  reportComment.mockResolvedValue({ ok: false, code: "already" });
  expect(await reportCommentAction(ID, idle, form("illegal"))).toMatchObject({
    problem: "already",
  });
  expect(sendPoolEmails).not.toHaveBeenCalled();
});
