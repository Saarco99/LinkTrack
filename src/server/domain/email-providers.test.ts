import { describe, expect, it } from "vitest";
import { emailAccountInputSchema } from "./email-account";
import { detectProvider, guidedAccountInput, presetOf, PROVIDER_PRESETS } from "./email-providers";

describe("detectProvider", () => {
  it.each([
    ["nova@gmail.com", "gmail"],
    ["Nova@GoogleMail.com", "gmail"],
    ["nova@icloud.com", "icloud"],
    ["nova@me.com", "icloud"],
    ["nova@yahoo.co.uk", "yahoo"],
    ["nova@hotmail.fr", "outlook"],
    ["nova@outlook.com", "outlook"],
    ["nova@example.com", null],
    ["not an address", null],
  ])("%s → %s", (email, provider) => {
    expect(detectProvider(email)).toBe(provider);
  });
});

describe("guidedAccountInput", () => {
  it("fills every server setting and passes the settings schema", () => {
    const input = guidedAccountInput("gmail", {
      fromName: " Nova Lights ",
      fromEmail: "nova@gmail.com",
      appPassword: "abcd efgh ijkl mnop",
    });
    const parsed = emailAccountInputSchema(null).parse(input);
    expect(parsed).toMatchObject({
      fromName: "Nova Lights",
      fromEmail: "nova@gmail.com",
      smtp: {
        host: "smtp.gmail.com",
        port: 465,
        security: "tls",
        username: "nova@gmail.com",
        password: "abcdefghijklmnop",
      },
      imap: { host: "imap.gmail.com", port: 993, username: "nova@gmail.com" },
      dailyCap: 50,
    });
  });

  it("keeps stored passwords when none is typed", () => {
    const input = guidedAccountInput("icloud", {
      fromName: "Nova Lights",
      fromEmail: "nova@icloud.com",
    });
    expect(input.smtpPassword).toBeUndefined();
    expect(emailAccountInputSchema({ smtp: true, imap: true }).safeParse(input).success).toBe(true);
    expect(emailAccountInputSchema(null).safeParse(input).success).toBe(false);
  });

  it("reports a missing address on the address field", () => {
    const result = emailAccountInputSchema(null).safeParse(
      guidedAccountInput("yahoo", { fromName: "Nova", appPassword: "x" }),
    );
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path[0])).toContain("fromEmail");
  });
});

describe("presetOf", () => {
  it("recognises stored preset settings and nothing else", () => {
    expect(presetOf(PROVIDER_PRESETS.yahoo.smtp)).toBe("yahoo");
    expect(presetOf({ host: "smtp.example.com", port: 587 })).toBeNull();
  });
});
