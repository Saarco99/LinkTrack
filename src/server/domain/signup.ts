export type SignUpDecision =
  | { allowed: true; reason: "first_user" | "open_signup" }
  | { allowed: false; reason: "signup_closed" };

/**
 * The first user of an instance gets in and owns its workspace. When the
 * instance names its owner (OWNER_EMAIL), only that address may be the first
 * account, so a stranger who finds a fresh install cannot claim it first.
 * After that, sign-up stays closed unless the instance owner sets
 * ALLOW_SIGNUP=true (see docs/PROJECT_CONTEXT.md §10.1).
 *
 * `email` is the address being signed up; it is unknown while the sign-up
 * page renders, and then the form is shown.
 */
export function decideSignUp(input: {
  existingUserCount: number;
  allowSignup: boolean;
  ownerEmail?: string;
  email?: string;
}): SignUpDecision {
  if (input.existingUserCount === 0) {
    const owner = input.ownerEmail?.trim().toLowerCase();
    if (!owner || input.email === undefined || input.email.trim().toLowerCase() === owner) {
      return { allowed: true, reason: "first_user" };
    }
    return { allowed: false, reason: "signup_closed" };
  }
  if (input.allowSignup) return { allowed: true, reason: "open_signup" };
  return { allowed: false, reason: "signup_closed" };
}

/** Every new user owns one new workspace; invites into existing ones come with label mode. */
export function defaultWorkspaceName(userName: string): string {
  const trimmed = userName.trim();
  return trimmed === "" ? "My workspace" : trimmed;
}
