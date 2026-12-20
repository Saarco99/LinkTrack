import { beforeEach, describe, expect, it, vi } from "vitest";
import { NEW_LIST } from "@/server/domain/contacts/lists";
import { idleAddToListState } from "./add-to-list-state";

const { requireMember, addToList, getContactList, removeFromList, redirect, refresh } = vi.hoisted(
  () => ({
    requireMember: vi.fn(),
    addToList: vi.fn(),
    getContactList: vi.fn(),
    removeFromList: vi.fn(),
    redirect: vi.fn((href: string) => {
      throw new Error(`redirect ${href}`);
    }),
    refresh: vi.fn(),
  }),
);
vi.mock("next/cache", () => ({ refresh }));
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/server/auth/session", () => ({ requireMember }));
vi.mock("@/server/repositories/contact-lists", () => ({
  addToList,
  getContactList,
  removeFromList,
  deleteList: vi.fn(),
  renameList: vi.fn(),
}));

const { addContactsToListAction, removeMembersAction } = await import("./actions");

const MARA = "0b6c4f5e-3a8f-4d4b-9a51-1f1c2d3e4f50";
const INES = "1c7d5a6f-4b9a-4e5c-8b62-2a2d3e4f5a61";

function form(fields: Record<string, string | string[]>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    for (const one of [value].flat()) data.append(name, one);
  }
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  requireMember.mockResolvedValue({ membership: { workspaceId: "ws-1" } });
  addToList.mockResolvedValue({ added: 2, full: 0 });
});

describe("addContactsToListAction", () => {
  it("does nothing for someone who is not signed in", async () => {
    requireMember.mockRejectedValue(new Error("not signed in"));
    await expect(
      addContactsToListAction(idleAddToListState, form({ contactId: MARA, list: "openers" })),
    ).rejects.toThrow("not signed in");
    expect(addToList).not.toHaveBeenCalled();
  });

  it("adds the ticked people to a picked list, in the member's workspace", async () => {
    const state = await addContactsToListAction(
      idleAddToListState,
      form({ contactId: [MARA, INES], list: "Openers" }),
    );
    expect(state).toEqual({ status: "added", list: "openers", added: 2, full: 0 });
    expect(addToList).toHaveBeenCalledWith("ws-1", "openers", [MARA, INES]);
  });

  it("starts a new list from a typed name", async () => {
    await addContactsToListAction(
      idleAddToListState,
      form({ contactId: MARA, list: NEW_LIST, newName: " Labels " }),
    );
    expect(addToList).toHaveBeenCalledWith("ws-1", "labels", [MARA]);
  });

  it("explains what is missing and keeps what was typed", async () => {
    expect(
      await addContactsToListAction(idleAddToListState, form({ list: "openers" })),
    ).toMatchObject({ status: "error", error: "pick_someone" });
    expect(
      await addContactsToListAction(
        idleAddToListState,
        form({ contactId: MARA, list: NEW_LIST, newName: "" }),
      ),
    ).toEqual({
      status: "error",
      error: "required",
      values: { list: NEW_LIST, newName: "" },
    });
    expect(
      await addContactsToListAction(
        idleAddToListState,
        form({ contactId: "not-an-id", list: "a" }),
      ),
    ).toMatchObject({ status: "error", error: "pick_someone" });
    expect(addToList).not.toHaveBeenCalled();
  });
});

describe("removeMembersAction", () => {
  it("stays on the list while people are left on it", async () => {
    getContactList.mockResolvedValue({ name: "openers", members: 1, lastCampaign: null });
    await removeMembersAction("openers", form({ contactId: MARA }));
    expect(removeFromList).toHaveBeenCalledWith("ws-1", "openers", [MARA]);
    expect(refresh).toHaveBeenCalled();
  });

  it("goes back to all lists, with a note, when the last person left", async () => {
    getContactList.mockResolvedValue(null);
    await expect(removeMembersAction("openers", form({ contactId: MARA }))).rejects.toThrow(
      "redirect /contacts/lists?ended=1",
    );
  });
});
