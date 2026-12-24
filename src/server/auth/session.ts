import "server-only";
import { io } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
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

/*
 * Once per page render: the layout, its banner and the page all ask. React
 * keeps the result for one render only. Server Actions and route handlers run
 * outside a render, where `cache` keeps nothing, so each call there checks the
 * session again, and the render after an action starts with a fresh cache.
 */
const loadMember = cache(async (): Promise<CurrentMember | "signed_out" | "no_workspace"> => {
  // Next.js also renders these pages when nobody is looking: at build time, for
  // links in view, and a second time after each page to fill the browser's
  // prefetch cache. Those renders never wait for the database, so what they ask
  // it is thrown away. They stop here, before the headers: a page that reads
  // them is rendered for each prefetch, and the build never needs runtime env.
  await io();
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
});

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
