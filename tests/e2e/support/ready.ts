import { expect, type Locator } from "@playwright/test";

/** React has taken over this control. Until then a key press on it can be lost. */
export async function isReady(control: Locator): Promise<void> {
  await expect
    .poll(() =>
      control.evaluate((element) =>
        Object.keys(element).some((key) => key.startsWith("__reactProps")),
      ),
    )
    .toBe(true);
}
