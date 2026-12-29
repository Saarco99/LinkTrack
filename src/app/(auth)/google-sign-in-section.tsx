import { connection } from "next/server";
import { googleSignInEnabled } from "@/server/auth/google";
import { GoogleSignIn } from "./google-sign-in";

/** Only when the instance has Google sign-in set up; read at request time. */
export async function GoogleSignInSection({ side }: { side?: "listener" }) {
  await connection();
  if (!googleSignInEnabled()) return null;
  return <GoogleSignIn side={side} />;
}
