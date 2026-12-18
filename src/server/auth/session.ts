import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/server/auth/auth";
import { getActiveMembership, type Membership } from "@/server/services/workspaces";

export interface CurrentMember {
  user: { id: string; name: string; email: string; twoFactorEnabled: boolean };
  membership: Membership;
  /** The session's id (not its token): safe to log. */
  sessionId: string;
  /** When this session began, for actions that need a recent sign-in. */
  signedInAt: Date;
}

async function loadMember(): Promise<CurrentMember | "signed_out" | "no_workspace"> {
  // Read request headers before touching auth: during prerendering this is what
  // defers the rest to request time, so the build never needs runtime env.
  const requestHeaders = await headers();
  const session = await getAuth().api.getSession({ headers: requestHeaders });
  if (!session) return "signed_out";

  const membership = await getActiveMembership(session.user.id);
  if (!membership) return "no_workspace";

  return {
    user: {
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
      twoFactorEnabled: session.user.twoFactorEnabled === true,
    },
    membership,
    sessionId: session.session.id,
    signedInAt: session.session.createdAt,
  };
}

/**
 * The security boundary for authenticated pages and actions: checks the session
 * against the database and resolves the workspace every query must be scoped to.
 * The proxy's cookie check is only a fast redirect, never a substitute.
 */
export async function requireMember(): Promise<CurrentMember> {
  const member = await loadMember();
  if (member === "signed_out") redirect("/sign-in");
  if (member === "no_workspace") redirect("/no-workspace");
  return member;
}

/** The same check for route handlers, which answer 401 instead of redirecting. */
export async function findMember(): Promise<CurrentMember | null> {
  const member = await loadMember();
  return typeof member === "string" ? null : member;
}
