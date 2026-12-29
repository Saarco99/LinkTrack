"use server";

import { requireMember } from "@/server/auth/session";
import { createPassword, type CreatePasswordState } from "@/server/services/create-password";

export async function createPasswordAction(
  _previous: CreatePasswordState,
  formData: FormData,
): Promise<CreatePasswordState> {
  return createPassword(await requireMember(), formData);
}
