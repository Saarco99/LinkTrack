import "server-only";
import { notFound, redirect } from "next/navigation";
import { adminAccess } from "@/server/domain/admin-access";
import { recordAdminSessionOnce } from "@/server/repositories/admin-audit";
import { getPlatformAccess } from "@/server/repositories/platform-access";
import { requireMember, type CurrentMember } from "./session";

export interface CurrentAdmin {
  user: CurrentMember["user"];
}

/**
 * The security boundary for /admin pages and actions. Anyone who is not an
 * active admin gets the ordinary 404. `allowWithoutTwoFactor` is only for the
 * page that asks an admin to turn two-step sign-in on.
 */
export async function requireAdmin(
  options: { allowWithoutTwoFactor?: boolean } = {},
): Promise<CurrentAdmin> {
  const member = await requireMember();
  const access = await getPlatformAccess(member.user.id);
  const decision = access ? adminAccess(access) : "not_found";
  if (decision === "not_found") notFound();
  if (decision === "needs_two_factor") {
    if (!options.allowWithoutTwoFactor) redirect("/admin/two-factor");
  } else {
    await recordAdminSessionOnce(member.user.id, member.sessionId);
  }
  return { user: member.user };
}

/** For the app menu: whether to show the Admin link. Never a security check. */
export async function showsAdminLink(userId: string): Promise<boolean> {
  const access = await getPlatformAccess(userId);
  return access !== null && adminAccess(access) !== "not_found";
}
