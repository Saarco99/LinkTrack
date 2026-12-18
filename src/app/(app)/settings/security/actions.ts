"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/lib/password-limits";
import { requireMember } from "@/server/auth/session";
import { createFirstPassword } from "@/server/services/first-password";

export type CreatePasswordProblem = "passwordLength" | "mismatch" | "signInAgain" | "alreadySet";
export type CreatePasswordState = { problem: CreatePasswordProblem | null };

const passwordSchema = z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH);

export async function createPasswordAction(
  _previous: CreatePasswordState,
  formData: FormData,
): Promise<CreatePasswordState> {
  const { user, signedInAt } = await requireMember();
  const password = passwordSchema.safeParse(formData.get("newPassword"));
  if (!password.success) return { problem: "passwordLength" };
  if (password.data !== formData.get("confirmPassword")) return { problem: "mismatch" };
  const result = await createFirstPassword({
    userId: user.id,
    password: password.data,
    signedInAt,
  });
  if (!result.ok) {
    return { problem: result.code === "sign_in_again" ? "signInAgain" : "alreadySet" };
  }
  refresh();
  return { problem: null };
}
