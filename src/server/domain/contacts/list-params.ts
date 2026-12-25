import { contactRoles, type ContactRole } from "./contact-options";
import { rankByWarmth, warmContactIds, type Warmth } from "./warmth";

/** The Contacts page's filters, read from its address so the export downloads the same people. */
export interface ContactListParams {
  archived: boolean;
  query: string;
  tag: string;
  genre: string;
  role: ContactRole | undefined;
  warmOnly: boolean;
  warmestFirst: boolean;
}

/** The address keys that carry the filters, in the order the page writes them. */
export const contactListParamKeys = [
  "archived",
  "q",
  "tag",
  "genre",
  "role",
  "warm",
  "sort",
] as const;

type SearchParams = Readonly<Record<string, string | string[] | undefined>>;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function isRole(value: string | undefined): value is ContactRole {
  return (contactRoles as readonly string[]).includes(value ?? "");
}

export function parseContactListParams(params: SearchParams): ContactListParams {
  const role = first(params.role);
  return {
    archived: first(params.archived) === "1",
    query: first(params.q)?.trim().slice(0, 200) ?? "",
    tag: first(params.tag)?.trim().slice(0, 50) ?? "",
    genre: first(params.genre)?.trim().slice(0, 50) ?? "",
    role: isRole(role) ? role : undefined,
    warmOnly: first(params.warm) === "1",
    warmestFirst: first(params.sort) === "warm",
  };
}

/** One filter that narrows the list, so a line can say which ones are on. */
export type AppliedContactFilter =
  | { kind: "query" | "tag" | "genre"; value: string }
  | { kind: "role"; value: ContactRole }
  | { kind: "warm" };

/** The filters that narrow the list, in the form's order; the order and the archive are not among them. */
export function appliedContactFilters(params: ContactListParams): AppliedContactFilter[] {
  const applied: AppliedContactFilter[] = [];
  if (params.query !== "") applied.push({ kind: "query", value: params.query });
  if (params.tag !== "") applied.push({ kind: "tag", value: params.tag });
  if (params.genre !== "") applied.push({ kind: "genre", value: params.genre });
  if (params.role !== undefined) applied.push({ kind: "role", value: params.role });
  if (params.warmOnly) applied.push({ kind: "warm" });
  return applied;
}

/** Whether a filter narrows the list; the order alone does not. */
export function isContactListFiltered(params: ContactListParams): boolean {
  return appliedContactFilters(params).length > 0;
}

/** The filters' address keys and values, without the page number. */
export function contactListSearch(params: SearchParams): URLSearchParams {
  const search = new URLSearchParams();
  for (const key of contactListParamKeys) {
    const value = first(params[key]);
    if (value) search.set(key, value);
  }
  return search;
}

/** The repository filter for these params; warmth decides the warm-only and warmest-first ones. */
export function contactListFilter(params: ContactListParams, warmth: ReadonlyMap<string, Warmth>) {
  return {
    archived: params.archived,
    query: params.query,
    tag: params.tag,
    genre: params.genre,
    role: params.role,
    ids: params.warmOnly ? warmContactIds(warmth) : undefined,
    rankedIds: params.warmestFirst ? rankByWarmth(warmth) : undefined,
  };
}
