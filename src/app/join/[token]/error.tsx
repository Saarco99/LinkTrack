"use client";

import { ErrorPage } from "@/components/error-page";

/** For somebody who may have no account: no link into the app. */
export default function JoinError({ retry }: { retry: () => void }) {
  return <ErrorPage retry={retry} />;
}
