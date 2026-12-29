"use server";

import { requireListener } from "@/server/auth/session";
import { createPassword, type CreatePasswordState } from "@/server/services/create-password";

export async function createListenerPasswordAction(
  _previous: CreatePasswordState,
  formData: FormData,
): Promise<CreatePasswordState> {
  return createPassword(await requireListener(), formData);
}
