"use client";

import { useSyncExternalStore } from "react";
import { isIos } from "@/lib/home-screen";

const neverChanges = () => () => {};

/** Whether this is an iPhone or iPad. False in the server HTML. */
export function useIos(): boolean {
  return useSyncExternalStore(
    neverChanges,
    () => isIos(navigator),
    () => false,
  );
}
