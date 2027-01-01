"use client";

import { ErrorPage } from "@/components/error-page";

/**
 * For every page without an error page of its own, and for an area whose
 * layout failed, so also for recipients: no link into the app here.
 */
export default function RootError({ retry }: { retry: () => void }) {
  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center px-5 py-16">
      <ErrorPage retry={retry} />
    </main>
  );
}
