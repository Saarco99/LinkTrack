import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { isPersonalCopy } from "@/server/services/licence";

async function Decide({ children }: { children: ReactNode }) {
  // Read when someone opens the page: the licence is not known at build time.
  await connection();
  return isPersonalCopy() ? null : children;
}

/** Shows its children except on a personal copy, which has no plans (ADR 0005). */
export function HiddenOnPersonalCopy({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <Decide>{children}</Decide>
    </Suspense>
  );
}
