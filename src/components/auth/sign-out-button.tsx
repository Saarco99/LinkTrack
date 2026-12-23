"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { loadPage } from "@/lib/full-page-load";

export function SignOutButton({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState(false);

  async function signOut() {
    setPending(true);
    await authClient.signOut();
    loadPage("/sign-in");
  }

  return (
    <Button type="button" variant="ghost" size="sm" onClick={signOut} pending={pending}>
      {children}
    </Button>
  );
}
