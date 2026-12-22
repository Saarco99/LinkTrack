export type SignUpDecision =
  | { allowed: true; reason: "first_user" | "open_signup" }
  | { allowed: false; reason: "signup_closed" | "personal_copy" | "account_limit" };

export interface SignUpAccountCap {
  max: number;
  /** A copy without a licence: it says so, and points teams to the hosted site. */
  personal: boolean;
}

/**
 * The first user of an instance gets in and owns its workspace. When the
 * instance names its owner (OWNER_EMAIL), only that address may be the first
 * account, so a stranger who finds a fresh install cannot claim it first.
 * After that, sign-up stays closed unless the instance owner sets
 * ALLOW_SIGNUP=true (see docs/PROJECT_CONTEXT.md §10.1).
 *
 * `email` is the address being signed up; it is unknown while the sign-up
 * page renders, and then the form is shown.
 *
 * `accountCap` comes from the licence (ADR 0005): a personal copy has room for
 * one account, a licence may set a number. It only ever closes sign-up.
 */
export function decideSignUp(input: {
  existingUserCount: number;
  allowSignup: boolean;
  ownerEmail?: string;
  email?: string;
  accountCap?: SignUpAccountCap | null;
}): SignUpDecision {
  if (input.existingUserCount === 0) {
    const owner = input.ownerEmail?.trim().toLowerCase();
    if (!owner || input.email === undefined || input.email.trim().toLowerCase() === owner) {
      return { allowed: true, reason: "first_user" };
    }
    return { allowed: false, reason: "signup_closed" };
  }
  const cap = input.accountCap;
  if (cap?.personal) return { allowed: false, reason: "personal_copy" };
  if (cap && input.existingUserCount >= cap.max) {
    return { allowed: false, reason: input.allowSignup ? "account_limit" : "signup_closed" };
  }
  if (input.allowSignup) return { allowed: true, reason: "open_signup" };
  return { allowed: false, reason: "signup_closed" };
}

/** Every new user owns one new workspace; invites into existing ones come with label mode. */
export function defaultWorkspaceName(userName: string): string {
  const trimmed = userName.trim();
  return trimmed === "" ? "My workspace" : trimmed;
}
