"use client";

import { useState, type ReactNode } from "react";
import { endSession } from "@/components/auth/end-session";
import { Button } from "@/components/ui/button";
import { loadPage } from "@/lib/full-page-load";

export function SignOutButton({
  to = "/sign-in",
  children,
}: {
  /** The page for after that. */
  to?: `/${string}`;
  children: ReactNode;
}) {
  const [pending, setPending] = useState(false);

  async function signOut() {
    setPending(true);
    if (await endSession()) loadPage(to);
    else setPending(false);
  }

  return (
    <Button type="button" variant="ghost" size="sm" onClick={signOut} pending={pending}>
      {children}
    </Button>
  );
}
