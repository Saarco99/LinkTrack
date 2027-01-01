import { expect, it } from "vitest";
import messages from "@/i18n/messages/en.json";
import { GLOBAL_ERROR_TEXTS } from "./global-error-texts";

it("says the same as the other error pages", () => {
  expect(messages.errorPage).toMatchObject(GLOBAL_ERROR_TEXTS);
});
