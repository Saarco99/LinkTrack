import { contactLimits } from "./contact-options";
import { normalizeLabels, splitLabelList } from "./normalize";

/*
 * Contact lists are the contacts' tags under a friendlier name: one concept
 * instead of two, already filled by CSV imports and already searchable.
 */

export type ListNameError = "required" | "too_long" | "invalid";
export type ListNameResult = { ok: true; name: string } | { ok: false; error: ListNameError };

/** A list name in its stored form: one label, trimmed and lowercased. */
export function normalizeListName(value: string): ListNameResult {
  const parts = splitLabelList(value);
  // Separators would split it into several lists when contacts are edited.
  if (parts.length > 1) return { ok: false, error: "invalid" };
  const result = normalizeLabels(parts, { maxItems: 1, maxLength: contactLimits.tags.maxLength });
  if (!result.ok) return { ok: false, error: "too_long" };
  const [name] = result.value;
  return name ? { ok: true, name } : { ok: false, error: "required" };
}

/** The "New list…" choice. A comma splits list names, so no real list can be called this. */
export const NEW_LIST = ",new";

export type ListChoiceResult =
  { ok: true; name: string } | { ok: false; error: ListNameError | "pick_list" };

/** Which list "Add to list" means: a picked one, or a new one typed next to it. */
export function parseListChoice(input: {
  list: string | null;
  newName: string | null;
}): ListChoiceResult {
  if (input.list === NEW_LIST) return normalizeListName(input.newName ?? "");
  if (!input.list) return { ok: false, error: "pick_list" };
  return normalizeListName(input.list);
}
