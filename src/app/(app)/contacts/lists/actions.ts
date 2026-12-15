"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { FormState } from "@/lib/form";
import { requireMember } from "@/server/auth/session";
import {
  addToList,
  deleteList,
  normalizeListName,
  removeFromList,
  renameList,
} from "@/server/repositories/contact-lists";

const idListSchema = z.array(z.uuid()).max(5_000);

const listHref = (name: string) => `/contacts/lists/edit?name=${encodeURIComponent(name)}`;

function contactIdsOf(formData: FormData): string[] | null {
  const parsed = idListSchema.safeParse(formData.getAll("contactId"));
  return parsed.success ? parsed.data : null;
}

export async function createListAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { membership } = await requireMember();
  const raw = formData.get("name");
  const values = { name: typeof raw === "string" ? raw : "" };
  const name = normalizeListName(values.name);
  if (!name.ok) return { status: "error", values, fieldErrors: { name: name.error } };
  const contactIds = contactIdsOf(formData);
  if (!contactIds || contactIds.length === 0) {
    return { status: "error", values, fieldErrors: { contactId: "pick_someone" } };
  }
  await addToList(membership.workspaceId, name.name, contactIds);
  redirect(listHref(name.name));
}

export async function addMembersAction(list: string, formData: FormData): Promise<void> {
  const { membership } = await requireMember();
  const name = normalizeListName(list);
  const contactIds = contactIdsOf(formData);
  if (!name.ok || !contactIds) return;
  await addToList(membership.workspaceId, name.name, contactIds);
  refresh();
}

export async function removeMembersAction(list: string, formData: FormData): Promise<void> {
  const { membership } = await requireMember();
  const name = normalizeListName(list);
  const contactIds = contactIdsOf(formData);
  if (!name.ok || !contactIds) return;
  await removeFromList(membership.workspaceId, name.name, contactIds);
  refresh();
}

export async function renameListAction(
  list: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { membership } = await requireMember();
  const raw = formData.get("name");
  const values = { name: typeof raw === "string" ? raw : "" };
  const from = normalizeListName(list);
  const to = normalizeListName(values.name);
  if (!to.ok) return { status: "error", values, fieldErrors: { name: to.error } };
  if (!from.ok) return { status: "error", values, fieldErrors: {}, formError: "notFound" };
  await renameList(membership.workspaceId, from.name, to.name);
  redirect(listHref(to.name));
}

export async function deleteListAction(list: string): Promise<void> {
  const { membership } = await requireMember();
  const name = normalizeListName(list);
  if (name.ok) await deleteList(membership.workspaceId, name.name);
  redirect("/contacts/lists?deleted=1");
}
