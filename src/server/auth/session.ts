import "server-only";
import { io } from "next/cache";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { getAuth } from "@/server/auth/auth";
import {
  getListenerProfile,
  poolBlockReason,
  poolIsOff,
  poolIsThereFor,
  type ListenerProfile,
} from "@/server/services/listeners";
import { workspaceHasChat } from "@/server/services/pool-chats";
import { privatePoolsAreOff, takesPartNow } from "@/server/repositories/private-pool-access";
import {
  sentToYouIsOff,
  sentToYouStanding,
  type SentToYouStanding,
} from "@/server/services/sent-to-you";
import { getActiveMembership, type Membership } from "@/server/services/workspaces";

interface SignedIn {
  user: {
    id: string;
    name: string;
    email: string;
    emailVerified: boolean;
    twoFactorEnabled: boolean;
  };
  /** The session's id (not its token): safe to log. */
  sessionId: string;
  /** When this session began, for actions that need a recent sign-in. */
  signedInAt: Date;
}

export interface CurrentMember extends SignedIn {
  membership: Membership;
}

/** Somebody on the listener side of LinkTrack (ADR-0007). */
export interface CurrentListener extends SignedIn {
  /** Null until they said who they are, on the first visit. */
  profile: ListenerProfile | null;
  /**
   * Whether the pool itself is there for them now. When it is not, a listener
   * still reaches their settings, their data and the button that deletes it.
   */
  open: boolean;
  /** Private pools are there for them now (ADR-0012), with or without the pool for everybody. */
  inPrivatePools: boolean;
  /** Why an admin shut the account out of the pool; `open` and `inPrivatePools` are false then. */
  blocked: string | null;
}

/** Somebody who takes part in private pools and has said who they are. */
export interface PrivatePoolsPerson extends SignedIn {
  profile: ListenerProfile;
  /** Null for somebody who only listens: they join pools, and make none. */
  membership: Membership | null;
}

/** Anybody who is signed in and has a side of LinkTrack, whichever it is. */
export interface AccountHolder extends SignedIn {
  isArtist: boolean;
  /** The track pool is there for them now. */
  hasPool: boolean;
  /** Private pools are. */
  hasPrivatePools: boolean;
}

/**
 * Somebody with an inbox: in the pool, as a listener, as an artist or as both
 * (ADR-0008), or for the promos that came to their address (ADR-0011).
 */
export interface InboxOwner extends SignedIn {
  /** The workspace whose chats they read; null for somebody who only listens. */
  workspaceId: string | null;
  /** Null for an artist to whom the pool is not open. */
  listener: CurrentListener | null;
  /** They have messages and notifications. Without, the promos are all that is there. */
  hasChats: boolean;
  sentToYou: SentToYouStanding;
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
      emailVerified: session.user.emailVerified,
      twoFactorEnabled: session.user.twoFactorEnabled === true,
    },
    sessionId: session.session.id,
    signedInAt: session.session.createdAt,
  };
});

const loadMembership = cache(getActiveMembership);

const loadPoolIsThere = cache((email: string, emailVerified: boolean) =>
  poolIsThereFor({ email, emailVerified }),
);
const loadListenerProfile = cache(getListenerProfile);
const loadPoolBlock = cache(poolBlockReason);
const loadHasChat = cache(workspaceHasChat);
const loadSentToYou = cache(sentToYouStanding);
const loadInPrivatePools = cache((userId: string) => takesPartNow(userId));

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
  if (!membership) redirect((await listenerSide(signedIn)) ? "/pool" : "/no-workspace");
  return { ...signedIn, membership };
}

/** Whether the pool is there for the signed-in account. Asked once for each page, however many parts need it. */
export const poolIsThereForSignedIn = (user: SignedIn["user"]): Promise<boolean> =>
  loadPoolIsThere(user.email, user.emailVerified);

/** The same for private pools, which an artist may have without the pool for everybody. */
export const privatePoolsAreThereForSignedIn = (user: SignedIn["user"]): Promise<boolean> =>
  loadInPrivatePools(user.id);

/** The same check for route handlers, which answer 401 instead of redirecting. */
export async function findMember(): Promise<CurrentMember | null> {
  const signedIn = await loadSession();
  const membership = signedIn && (await loadMembership(signedIn.user.id));
  return membership ? { ...signedIn, membership } : null;
}

/** For actions about the account itself, which artists and listeners both have. */
export async function findAccount(): Promise<AccountHolder | null> {
  const signedIn = await loadSession();
  if (!signedIn) return null;
  const [membership, listener] = await Promise.all([
    loadMembership(signedIn.user.id),
    listenerSide(signedIn),
  ]);
  if (!membership && !listener) return null;
  return {
    ...signedIn,
    isArtist: membership !== null,
    hasPool: listener?.open ?? false,
    hasPrivatePools: listener?.inPrivatePools ?? false,
  };
}

/** The account's listener side, or null when it has none and no kind of pool is there for it. */
async function listenerSide(signedIn: SignedIn): Promise<CurrentListener | null> {
  const [isThere, inPrivatePools, profile, blocked] = await Promise.all([
    poolIsThereForSignedIn(signedIn.user),
    loadInPrivatePools(signedIn.user.id),
    loadListenerProfile(signedIn.user.id),
    loadPoolBlock(signedIn.user.id),
  ]);
  if (!isThere && !inPrivatePools && !profile) return null;
  return { ...signedIn, profile, open: isThere && blocked === null, inPrivatePools, blocked };
}

/** Whether an artist has a listener account, or could say who they are and have one. */
export const hasListenerSide = async (signedIn: SignedIn): Promise<boolean> =>
  (await listenerSide(signedIn)) !== null;

/** Nothing under /pool is there for anybody: no reason to ask who somebody is. */
const everyPoolIsOff = () => poolIsOff() && privatePoolsAreOff();

/**
 * The security boundary for everything under /pool. Its queries are scoped by
 * the user, not by a workspace. What artists put in the pool also needs `open`
 * and a profile.
 */
export async function requireListener(): Promise<CurrentListener> {
  const signedIn = await loadSession();
  // While every pool is off there is nothing to sign in for.
  if (!signedIn) return everyPoolIsOff() ? notFound() : redirect("/sign-in");
  return (await listenerSide(signedIn)) ?? notFound();
}

/** The same check for route handlers, which answer 401 instead of redirecting. */
export async function findListener(): Promise<CurrentListener | null> {
  const signedIn = await loadSession();
  return signedIn && listenerSide(signedIn);
}

/**
 * Somebody who may hear what artists put in the pool: it is open to them, and
 * they said who they are. For the routes that send music.
 */
export async function findPoolListener(): Promise<CurrentListener | null> {
  const listener = await findListener();
  return listener?.open && listener.profile ? listener : null;
}

/**
 * The security boundary for private pools (ADR-0012): who takes part at all.
 * Which pool somebody is in, each query asks by itself
 * (repositories/private-pool-access.ts).
 */
export async function requirePrivatePools(): Promise<PrivatePoolsPerson> {
  const listener = await requireListener();
  if (!listener.inPrivatePools) notFound();
  // They say who they are first, where every listener does.
  return (await privatePoolsPerson(listener)) ?? redirect("/pool");
}

/** The same check for actions and route handlers, which answer instead of redirecting. */
export async function findPrivatePools(): Promise<PrivatePoolsPerson | null> {
  const listener = await findListener();
  return listener && privatePoolsPerson(listener);
}

/**
 * Who opened an invitation (/join/[token]), when they are signed in. That page
 * is there for everybody, so nobody is sent away.
 */
export async function findInvited(): Promise<Pick<
  CurrentListener,
  "user" | "profile" | "inPrivatePools"
> | null> {
  const signedIn = await loadSession();
  if (!signedIn) return null;
  const { user } = signedIn;
  const [profile, inPrivatePools] = await Promise.all([
    loadListenerProfile(user.id),
    loadInPrivatePools(user.id),
  ]);
  return { user, profile, inPrivatePools };
}

async function privatePoolsPerson(listener: CurrentListener): Promise<PrivatePoolsPerson | null> {
  const { user, sessionId, signedInAt, profile, inPrivatePools } = listener;
  if (!inPrivatePools || !profile) return null;
  return { user, sessionId, signedInAt, profile, membership: await loadMembership(user.id) };
}

/**
 * The inbox is there for everybody whom a pool is there for, and for an
 * artist who has a chat although it is not: what people wrote to them stays
 * readable. "Sent to you" needs no pool. Neither of the two gets anything else
 * of it.
 */
async function inboxOf(signedIn: SignedIn): Promise<InboxOwner | null> {
  const [listener, membership] = await Promise.all([
    listenerSide(signedIn),
    loadMembership(signedIn.user.id),
  ]);
  const workspaceId = membership?.workspaceId ?? null;
  const [sentToYou, hasChat] = await Promise.all([
    loadSentToYou(signedIn.user.id, workspaceId),
    listener === null && workspaceId !== null && loadHasChat(workspaceId),
  ]);
  const hasChats = listener !== null || hasChat;
  return hasChats || sentToYou === "on"
    ? { ...signedIn, workspaceId, listener, hasChats, sentToYou }
    : null;
}

/** The security boundary for /pool/inbox alone. Its queries take the user and the workspace. */
export async function requireInbox(): Promise<InboxOwner> {
  const signedIn = await loadSession();
  if (!signedIn) return everyPoolIsOff() && sentToYouIsOff() ? notFound() : redirect("/sign-in");
  return (await inboxOf(signedIn)) ?? notFound();
}

/** The same check for actions and route handlers, which answer instead of redirecting. */
export async function findInbox(): Promise<InboxOwner | null> {
  const signedIn = await loadSession();
  return signedIn && inboxOf(signedIn);
}
