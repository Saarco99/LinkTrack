export type SignUpDecision =
  | { allowed: true; reason: "first_user" | "open_signup" }
  | { allowed: false; reason: "signup_closed" };

/**
 * The first user of an instance always gets in and owns its workspace.
 * After that, sign-up stays closed unless the instance owner sets
 * ALLOW_SIGNUP=true (see docs/PROJECT_CONTEXT.md §10.1).
 */
export function decideSignUp(input: {
  existingUserCount: number;
  allowSignup: boolean;
}): SignUpDecision {
  if (input.existingUserCount === 0) return { allowed: true, reason: "first_user" };
  if (input.allowSignup) return { allowed: true, reason: "open_signup" };
  return { allowed: false, reason: "signup_closed" };
}

/** Every new user owns one new workspace; invites into existing ones come with label mode. */
export function defaultWorkspaceName(userName: string): string {
  const trimmed = userName.trim();
  return trimmed === "" ? "My workspace" : trimmed;
}
