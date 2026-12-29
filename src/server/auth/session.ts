import "server-only";
import { io } from "next/cache";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { getAuth } from "@/server/auth/auth";
import {
  getListenerProfile,
  poolIsOpenTo,
  type ListenerProfile,
} from "@/server/services/listeners";
import { getActiveMembership, type Membership } from "@/server/services/workspaces";

interface SignedIn {
  user: { id: string; name: string; email: string; twoFactorEnabled: boolean };
  /** The session's id (not its token): safe to log. */
  sessionId: string;
  /** When this session began, for actions that need a recent sign-in. */
  signedInAt: Date;
}

export interface CurrentMember extends SignedIn {
  membership: Membership;
}

/** Somebody the pool exists for; `profile` is null until they said who they are. */
export interface CurrentListener extends SignedIn {
  profile: ListenerProfile | null;
}

/*
 * Once per page render: the layout, its banner and the page all ask. React
 * keeps the result for one render only. Server Actions and route handlers run
 * outside a render, where `cache` keeps nothing, so each call there checks the
 * session again, and the render after an action starts with a fresh cache.
 */
const loadSession = cache(async (): Promise<SignedIn | null> => {
  // Next.js also renders these pages when nobody is looking: at build time, for
  // links in view, and a second time after each page to fill the browser's
  // prefetch cache. Those renders never wait for the database, so what they ask
  // it is thrown away. They stop here, before the headers: a page that reads
  // them is rendered for each prefetch, and the build never needs runtime env.
  await io();
  const requestHeaders = await headers();
  const session = await getAuth().api.getSession({ headers: requestHeaders });
  if (!session) return null;

  return {
    user: {
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
      twoFactorEnabled: session.user.twoFactorEnabled === true,
    },
    sessionId: session.session.id,
    signedInAt: session.session.createdAt,
  };
});

const loadMembership = cache(getActiveMembership);

const loadListenerProfile = cache(getListenerProfile);

/**
 * The security boundary for authenticated pages and actions: checks the session
 * against the database and resolves the workspace every query must be scoped to.
 * The proxy's cookie check is only a fast redirect, never a substitute.
 */
export async function requireMember(): Promise<CurrentMember> {
  const signedIn = await loadSession();
  if (!signedIn) redirect("/sign-in");
  const membership = await loadMembership(signedIn.user.id);
  // A listener has none (ADR-0007): their side of LinkTrack is the pool.
  if (!membership) redirect(poolIsOpenTo(signedIn.user.email) ? "/pool" : "/no-workspace");
  return { ...signedIn, membership };
}

/** The same check for route handlers, which answer 401 instead of redirecting. */
export async function findMember(): Promise<CurrentMember | null> {
  const signedIn = await loadSession();
  const membership = signedIn && (await loadMembership(signedIn.user.id));
  return membership ? { ...signedIn, membership } : null;
}

/**
 * The security boundary for the pool. Its queries are scoped by the user, not
 * by a workspace. While the pool does not exist for this address, neither do
 * its pages.
 */
export async function requireListener(): Promise<CurrentListener> {
  const signedIn = await loadSession();
  if (!signedIn) redirect("/sign-in");
  if (!poolIsOpenTo(signedIn.user.email)) notFound();
  return { ...signedIn, profile: await loadListenerProfile(signedIn.user.id) };
}

/** The same check for route handlers: null when signed out, and while the pool is closed. */
export async function findListener(): Promise<CurrentListener | null> {
  const signedIn = await loadSession();
  if (!signedIn || !poolIsOpenTo(signedIn.user.email)) return null;
  return { ...signedIn, profile: await loadListenerProfile(signedIn.user.id) };
}
