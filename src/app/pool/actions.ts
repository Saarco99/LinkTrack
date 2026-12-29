"use server";

import { refresh } from "next/cache";
import { fieldErrorsOf, type FieldErrors } from "@/lib/form";
import { requireListener } from "@/server/auth/session";
import { listenerProfileInputSchema } from "@/server/domain/listener-profile";
import { leavePool, saveListenerProfile, type LeavePoolResult } from "@/server/services/listeners";

export type ListenerFormState =
  | { status: "idle" }
  | { status: "saved" }
  | {
      status: "error";
      values: { publicName: string; role: string; genres: string[] };
      fieldErrors: FieldErrors;
    };

export async function saveListenerAction(
  _previous: ListenerFormState,
  formData: FormData,
): Promise<ListenerFormState> {
  const { user } = await requireListener();
  const text = (name: string) => {
    const sent = formData.get(name);
    return typeof sent === "string" ? sent : "";
  };
  const values = {
    publicName: text("publicName"),
    role: text("role"),
    genres: formData.getAll("genres").filter((genre) => typeof genre === "string"),
  };
  const parsed = listenerProfileInputSchema.safeParse(values);
  if (!parsed.success) return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  await saveListenerProfile(user.id, parsed.data);
  refresh();
  return { status: "saved" };
}

/** Deletes the listener side, and the account when it has nothing else. */
export async function leavePoolAction(): Promise<LeavePoolResult> {
  const { user, signedInAt } = await requireListener();
  return leavePool({ userId: user.id, signedInAt });
}
