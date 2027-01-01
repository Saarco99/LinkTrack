"use server";

import { refresh } from "next/cache";
import { notFound } from "next/navigation";
import { requireMember, type CurrentMember } from "@/server/auth/session";
import { pageInputSchema } from "@/server/domain/artist-page/editor";
import {
  changeAddress,
  hasArtistPages,
  savePage,
  startPage,
  turnPage,
  type ChangeAddressResult,
  type SavePageResult,
} from "@/server/services/artist-page-editor";

/** The signed-in artist, in a workspace that may have a page (`ARTIST_PAGES`). */
async function requireArtistPages(): Promise<CurrentMember> {
  const member = await requireMember();
  if (!(await hasArtistPages(member.membership.workspaceId))) notFound();
  return member;
}

export async function startPageAction(): Promise<void> {
  const { user, membership } = await requireArtistPages();
  await startPage(membership.workspaceId, user.name);
  refresh();
}

export type SavePageAnswer = SavePageResult | { ok: false; error: "invalid" };

/** `page`: everything as JSON. `picture:<part>`: the new pictures of links. */
export async function savePageAction(form: FormData): Promise<SavePageAnswer> {
  const { membership } = await requireArtistPages();
  const sent = form.get("page");
  const input = pageInputSchema.safeParse(typeof sent === "string" ? readJson(sent) : null);
  if (!input.success) return { ok: false, error: "invalid" };
  const files = new Map<string, Blob>();
  for (const { id } of input.data.parts) {
    const file = form.get(`picture:${id}`);
    if (file instanceof Blob) files.set(id, file);
  }
  const saved = await savePage(membership.workspaceId, input.data, files);
  if (saved.ok) refresh();
  return saved;
}

function readJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function turnPageAction(isOn: boolean): Promise<{ ok: boolean }> {
  const { user, membership } = await requireArtistPages();
  const { ok } = await turnPage(membership.workspaceId, isOn === true, user);
  refresh();
  return { ok };
}

export async function changeAddressAction(typed: string): Promise<ChangeAddressResult> {
  const { membership } = await requireArtistPages();
  const changed = await changeAddress(membership.workspaceId, String(typed));
  // A plan that ended while the page was open takes the field away.
  if (changed.ok || changed.error === "planNeeded") refresh();
  return changed;
}
