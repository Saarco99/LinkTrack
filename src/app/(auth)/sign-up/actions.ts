"use server";

import { z } from "zod";
import { refusesDisposableEmail } from "@/server/services/workspaces";

/**
 * Asked before the sign-up itself: with the instance mailer on, Better Auth
 * answers a refused sign-up like a successful one, so the person would wait
 * for an email that never comes. It says nothing about who has an account.
 */
export async function isRefusedEmailAction(email: string): Promise<boolean> {
  const parsed = z.string().max(320).safeParse(email);
  return parsed.success && refusesDisposableEmail(parsed.data);
}
