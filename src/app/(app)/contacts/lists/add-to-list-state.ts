/** What "Add to list" on the contacts screen shows after it ran. */
export type AddToListState =
  | { status: "idle" }
  | { status: "added"; list: string; added: number; full: number }
  | { status: "error"; error: string; values: { list: string; newName: string } };

export const idleAddToListState: AddToListState = { status: "idle" };

export const listHref = (name: string) => `/contacts/lists/view?name=${encodeURIComponent(name)}`;
