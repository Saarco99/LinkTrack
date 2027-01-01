import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { user } from "@/server/db/schema";
import {
  DEFAULT_APPEARANCE,
  storedAppearanceSchema,
  type Appearance,
  type AppTheme,
} from "@/server/domain/app-theme";

/** How the app looks to this person; the default for an account that never chose. */
export async function getAppearance(userId: string): Promise<Appearance> {
  const [row] = await db()
    .select({ theme: user.appTheme, accent: user.appAccent, pixelFont: user.pixelFont })
    .from(user)
    .where(eq(user.id, userId));
  return row ? storedAppearanceSchema.parse(row) : DEFAULT_APPEARANCE;
}

export async function saveAppearance(userId: string, appearance: Appearance): Promise<void> {
  await db()
    .update(user)
    .set({
      appTheme: appearance.theme,
      appAccent: appearance.accent,
      pixelFont: appearance.pixelFont,
    })
    .where(eq(user.id, userId));
}

/** Another theme, with the accent and the font as they are. */
export async function saveTheme(userId: string, theme: AppTheme): Promise<void> {
  await db().update(user).set({ appTheme: theme }).where(eq(user.id, userId));
}
