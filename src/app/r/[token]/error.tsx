"use client";

import { ErrorPage } from "@/components/error-page";

/** In the artist's look, for somebody without an account: no link into the app. */
export default function RecipientError({ retry }: { retry: () => void }) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-5 py-16">
      <ErrorPage retry={retry} />
    </main>
  );
}
