"use client";

import { ErrorPage } from "@/components/error-page";

/** Between the pool's bars, which have the way to the other pages. */
export default function PoolError({ retry }: { retry: () => void }) {
  return <ErrorPage retry={retry} />;
}
