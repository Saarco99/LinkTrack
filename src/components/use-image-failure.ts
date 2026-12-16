"use client";

import { useCallback, useState } from "react";

/**
 * Whether an <img> failed to load. A server-rendered image can fail before
 * React hydrates and listens for `error`, so the ref also checks the image
 * once it is attached: loaded with no pixels means it failed.
 */
export function useImageFailure() {
  const [failed, setFailed] = useState(false);
  const ref = useCallback((image: HTMLImageElement | null) => {
    if (image?.complete && image.naturalWidth === 0) setFailed(true);
  }, []);
  const onError = useCallback(() => setFailed(true), []);
  return { failed, setFailed, ref, onError };
}
