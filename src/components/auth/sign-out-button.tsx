"use client";

import { useState, type ReactNode } from "react";
import { endSession } from "@/components/auth/end-session";
import { Button } from "@/components/ui/button";
import { loadPage } from "@/lib/full-page-load";

export function SignOutButton({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState(false);

  async function signOut() {
    setPending(true);
    if (await endSession()) loadPage("/sign-in");
    else setPending(false);
  }

  return (
    <Button type="button" variant="ghost" size="sm" onClick={signOut} pending={pending}>
      {children}
    </Button>
  );
}
