interface Draft {
  text: string;
  /** Sent without a good answer. Sent again it has the same id, so it is there once. */
  failed: { id: string; words: string } | null;
}

/** What somebody typed in a chat and did not send, while this tab is open. */
export const chatDrafts = new Map<string, Draft>();

/** True while signing out would lose something of it. */
export const hasChatDraft = (): boolean =>
  [...chatDrafts.values()].some(({ text }) => text.trim() !== "");
