import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/server/auth/auth";
import { getActiveMembership, type Membership } from "@/server/services/workspaces";

export interface CurrentMember {
  user: { id: string; name: string; email: string; twoFactorEnabled: boolean };
  membership: Membership;
}

/**
 * The security boundary for authenticated pages and actions: checks the session
 * against the database and resolves the workspace every query must be scoped to.
 * The proxy's cookie check is only a fast redirect, never a substitute.
 */
export async function requireMember(): Promise<CurrentMember> {
  // Read request headers before touching auth: during prerendering this is what
  // defers the rest to request time, so the build never needs runtime env.
  const requestHeaders = await headers();
  const session = await getAuth().api.getSession({ headers: requestHeaders });
  if (!session) redirect("/sign-in");

  const membership = await getActiveMembership(session.user.id);
  if (!membership) redirect("/no-workspace");

  return {
    user: {
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
      twoFactorEnabled: session.user.twoFactorEnabled === true,
    },
    membership,
  };
}
