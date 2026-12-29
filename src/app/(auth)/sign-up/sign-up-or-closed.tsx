import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { currentSignUpDecision } from "@/server/services/workspaces";

const CLOSED_MESSAGE = {
  signup_closed: "signupClosed",
  personal_copy: "personalCopy",
  account_limit: "accountLimit",
} as const;

/**
 * Decided on the server: with the instance mailer on, Better Auth answers a
 * refused sign-up like a successful one (no enumeration), so the form alone
 * would show "Check your inbox" on a closed instance.
 */
export async function SignUpOrClosed({ children }: { children: ReactNode }) {
  await connection();
  const decision = await currentSignUpDecision();
  if (decision.allowed) return <div className="flex flex-col gap-4">{children}</div>;
  const t = await getTranslations("auth.errors");
  return (
    <p role="status" className="text-sm text-muted-foreground">
      {t(CLOSED_MESSAGE[decision.reason])}
    </p>
  );
}
