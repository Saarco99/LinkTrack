import { describe, expect, it } from "vitest";
import { parseAdminGrantArgs } from "./admin-grant-args";

describe("parseAdminGrantArgs", () => {
  it("grants by default", () => {
    expect(parseAdminGrantArgs(["owner@example.com"])).toEqual({
      ok: true,
      args: { email: "owner@example.com", revoke: false },
    });
  });

  it("revokes with --revoke before or after the email", () => {
    const expected = { ok: true, args: { email: "owner@example.com", revoke: true } };
    expect(parseAdminGrantArgs(["owner@example.com", "--revoke"])).toEqual(expected);
    expect(parseAdminGrantArgs(["--revoke", "owner@example.com"])).toEqual(expected);
  });

  it.each([
    ["no email", []],
    ["two emails", ["owner@example.com", "other@example.com"]],
    ["not an email", ["owner"]],
    ["an unknown flag", ["owner@example.com", "--force"]],
  ])("refuses %s", (_label, argv) => {
    expect(parseAdminGrantArgs(argv).ok).toBe(false);
  });
});
