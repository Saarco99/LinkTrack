import { connection } from "next/server";
import { Suspense } from "react";
import { googleSignInEnabled } from "@/server/auth/google";
import { GoogleSignIn } from "./google-sign-in";

/** Only when the instance has Google sign-in set up; read at request time. */
export async function GoogleSignInSection() {
  await connection();
  if (!googleSignInEnabled()) return null;
  return (
    <Suspense fallback={null}>
      <GoogleSignIn />
    </Suspense>
  );
}
