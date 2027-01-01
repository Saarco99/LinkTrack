"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { findAccount } from "@/server/auth/session";
import { APP_THEMES } from "@/server/domain/app-theme";
import { saveTheme } from "@/server/repositories/appearance";

/**
 * The quick choice in the menu behind the picture, for artists and listeners.
 * Accent and font stay as they are. False for what is no theme.
 */
export async function chooseThemeAction(theme: unknown): Promise<boolean> {
  const account = await findAccount();
  if (!account) redirect("/sign-in");
  const parsed = z.enum(APP_THEMES).safeParse(theme);
  if (!parsed.success) return false;
  await saveTheme(account.user.id, parsed.data);
  refresh();
  return true;
}
