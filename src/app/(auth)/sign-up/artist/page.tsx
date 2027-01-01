import type { Metadata } from "next";
import { ArtistSignUp } from "../artist-sign-up";

// Sent in one piece, so nothing moves while it loads: see ../../layout.tsx.
export const instant = false;

/** Search engines list /sign-up, which leads here. */
export const metadata: Metadata = { robots: { index: false } };

export default function ArtistSignUpPage() {
  return <ArtistSignUp />;
}
