"use client";

import type { ReactNode } from "react";
import { useSignOut } from "@/components/auth/sign-out";
import { Button } from "@/components/ui/button";

/** In words, next to the other things about the account. It asks first, like the one in the bars. */
export function SignOut({ children }: { children: ReactNode }) {
  const { signOut, pending, question } = useSignOut();
  return (
    <>
      <Button type="button" variant="ghost" size="sm" onClick={signOut} pending={pending}>
        {children}
      </Button>
      {question}
    </>
  );
}
