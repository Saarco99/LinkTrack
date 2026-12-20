"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { FormState } from "@/lib/form";
import { requireMember } from "@/server/auth/session";
import { normalizeListName, parseListChoice } from "@/server/domain/contacts/lists";
import {
  addToList,
  deleteList,
  getContactList,
  removeFromList,
  renameList,
} from "@/server/repositories/contact-lists";
import { listHref, type AddToListState } from "./add-to-list-state";

const idListSchema = z.array(z.uuid()).max(5_000);

function contactIdsOf(formData: FormData): string[] | null {
  const parsed = idListSchema.safeParse(formData.getAll("contactId"));
  return parsed.success ? parsed.data : null;
}

const text = (formData: FormData, name: string) => {
  const raw = formData.get(name);
  return typeof raw === "string" ? raw : "";
};

export async function createListAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { membership } = await requireMember();
  const values = { name: text(formData, "name") };
  const name = normalizeListName(values.name);
  if (!name.ok) return { status: "error", values, fieldErrors: { name: name.error } };
  const contactIds = contactIdsOf(formData);
  if (!contactIds || contactIds.length === 0) {
    return { status: "error", values, fieldErrors: { contactId: "pick_someone" } };
  }
  await addToList(membership.workspaceId, name.name, contactIds);
  redirect(listHref(name.name));
}

/** "Add to list" on the contacts screen: an existing list or a new one. */
export async function addContactsToListAction(
  _previous: AddToListState,
  formData: FormData,
): Promise<AddToListState> {
  const { membership } = await requireMember();
  const values = { list: text(formData, "list"), newName: text(formData, "newName") };
  const contactIds = contactIdsOf(formData);
  if (!contactIds || contactIds.length === 0) {
    return { status: "error", error: "pick_someone", values };
  }
  const choice = parseListChoice(values);
  if (!choice.ok) return { status: "error", error: choice.error, values };
  const { added, full } = await addToList(membership.workspaceId, choice.name, contactIds);
  refresh();
  return { status: "added", list: choice.name, added, full };
}

export async function addMembersAction(list: string, formData: FormData): Promise<void> {
  const { membership } = await requireMember();
  const name = normalizeListName(list);
  const contactIds = contactIdsOf(formData);
  if (!name.ok || !contactIds) return;
  await addToList(membership.workspaceId, name.name, contactIds);
  redirect(listHref(name.name));
}

export async function removeMembersAction(list: string, formData: FormData): Promise<void> {
  const { membership } = await requireMember();
  const name = normalizeListName(list);
  const contactIds = contactIdsOf(formData);
  if (!name.ok || !contactIds) return;
  await removeFromList(membership.workspaceId, name.name, contactIds);
  // A list lives through its people: removing the last one ends it.
  if (!(await getContactList(membership.workspaceId, name.name))) {
    redirect("/contacts/lists?ended=1");
  }
  refresh();
}

export async function renameListAction(
  list: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { membership } = await requireMember();
  const values = { name: text(formData, "name") };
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
