import "server-only";
import { eq, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { user } from "@/server/db/schema";
import { PLATFORM_ADMIN_ROLE } from "@/server/domain/admin-access";
import { recordAdminAudit } from "@/server/repositories/admin-audit";

export type GrantAdminResult =
  { ok: true; changed: boolean } | { ok: false; code: "user_not_found" | "ambiguous_email" };

/**
 * Grants or revokes the platform admin role. Only the server command line
 * calls this: no screen can make an admin, so a stolen admin session cannot
 * create more.
 */
export async function grantAdmin(input: {
  email: string;
  revoke: boolean;
}): Promise<GrantAdminResult> {
  const email = input.email.trim().toLowerCase();
  return db().transaction(async (tx) => {
    const [match, sameEmail] = await tx
      .select({ id: user.id, platformRole: user.platformRole })
      .from(user)
      .where(sql`lower(${user.email}) = ${email}`)
      .limit(2)
      .for("update");
    if (!match) return { ok: false, code: "user_not_found" } as const;
    // Two accounts differing only in letter case: guessing could promote the wrong one.
    if (sameEmail) return { ok: false, code: "ambiguous_email" } as const;

    const role = input.revoke ? null : PLATFORM_ADMIN_ROLE;
    if (match.platformRole === role) return { ok: true, changed: false } as const;

    await tx.update(user).set({ platformRole: role }).where(eq(user.id, match.id));
    await recordAdminAudit(
      {
        actorUserId: null,
        action: input.revoke ? "admin_revoked" : "admin_granted",
        targetType: "user",
        targetId: match.id,
        note: "cli",
      },
      tx,
    );
    return { ok: true, changed: true } as const;
  });
}
