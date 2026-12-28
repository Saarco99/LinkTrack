"use client";

import { useSyncExternalStore } from "react";
import { phoneOf } from "@/lib/home-screen";

const neverChanges = () => () => {};

/** The phone or tablet this is, or null on a computer and in the server HTML. */
export function usePhone(): "ios" | "android" | null {
  return useSyncExternalStore(
    neverChanges,
    () => phoneOf(navigator),
    () => null,
  );
}
