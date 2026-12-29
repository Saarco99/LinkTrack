import type { Page, Request } from "@playwright/test";

/** What a page sends by itself after it opens: the device's time zone, and nothing else. */
const DEVICE_CLOCK = /^\["[\w+-]+(?:\/[\w+-]+)*"\]$/;

/**
 * The Server Action behind the artist's next press. On a slow computer the
 * page's own report comes after the test started to listen, so it is skipped.
 */
export function waitForSave(page: Page): Promise<Request> {
  return page.waitForRequest(
    (sent) =>
      sent.headers()["next-action"] !== undefined && !DEVICE_CLOCK.test(sent.postData() ?? ""),
  );
}
