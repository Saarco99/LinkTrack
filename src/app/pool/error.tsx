"use client";

import { ErrorPage } from "@/components/error-page";

/** Under the pool's own bar, which has the way to the other pages. */
export default function PoolError({ retry }: { retry: () => void }) {
  return <ErrorPage retry={retry} />;
}
