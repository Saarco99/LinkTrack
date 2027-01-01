import type { Page } from "@playwright/test";

/** Another window covers the page, or it is in front again: no test can move a real window. */
export async function setInFront(page: Page, inFront: boolean): Promise<void> {
  await page.evaluate(
    (state) => {
      Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    },
    inFront ? "visible" : "hidden",
  );
}
