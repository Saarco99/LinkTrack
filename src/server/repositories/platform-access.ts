import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { user } from "@/server/db/schema";

export interface PlatformAccess {
  platformRole: string | null;
  twoFactorEnabled: boolean;
  suspended: boolean;
}

/** Read fresh on every call, so a role, 2FA or suspension change applies on the next request. */
export async function getPlatformAccess(userId: string): Promise<PlatformAccess | null> {
  const [row] = await db()
    .select({
      platformRole: user.platformRole,
      twoFactorEnabled: user.twoFactorEnabled,
      suspendedAt: user.suspendedAt,
    })
    .from(user)
    .where(eq(user.id, userId));
  if (!row) return null;
  return {
    platformRole: row.platformRole,
    twoFactorEnabled: row.twoFactorEnabled === true,
    suspended: row.suspendedAt !== null,
  };
}
