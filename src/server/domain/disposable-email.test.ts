import { describe, expect, it } from "vitest";
import { isDisposableEmail } from "./disposable-email";

describe("isDisposableEmail", () => {
  it("knows throwaway addresses, also under a subdomain and in capitals", () => {
    for (const email of ["a@mailinator.com", "a@inbox.mailinator.com", " A@YOPMAIL.com "]) {
      expect(isDisposableEmail(email)).toBe(true);
    }
  });

  it("lets real mailboxes in, with private relay addresses among them", () => {
    for (const email of [
      "nova@example.com",
      "nova.lights+promo@gmail.com",
      "x7@privaterelay.appleid.com",
      "nova@icloud.com",
      "nova@duck.com",
      "nova@proton.me",
      "nova@mymailinator.com.example.com",
    ]) {
      expect(isDisposableEmail(email)).toBe(false);
    }
  });

  it("leaves something that is not an address to the address check", () => {
    for (const value of ["", "mailinator.com", "a@"]) expect(isDisposableEmail(value)).toBe(false);
  });
});
