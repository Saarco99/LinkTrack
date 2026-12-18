export type AdminAccess = "allowed" | "needs_two_factor" | "not_found";

export const PLATFORM_ADMIN_ROLE = "admin";

/**
 * Who may open /admin. Everyone who is not an active admin gets the same
 * "not found", so the area's existence is not revealed. An admin must have
 * two-step sign-in on: the area can suspend accounts.
 */
export function adminAccess(input: {
  platformRole: string | null;
  twoFactorEnabled: boolean;
  suspended: boolean;
}): AdminAccess {
  if (input.platformRole !== PLATFORM_ADMIN_ROLE || input.suspended) return "not_found";
  return input.twoFactorEnabled ? "allowed" : "needs_two_factor";
}
