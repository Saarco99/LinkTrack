import { describe, expect, it } from "vitest";
import {
  generatePassword,
  hashPassword,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  verifyPassword,
} from "./password";

describe("generatePassword", () => {
  it("fits the configured length limits and uses a URL-safe alphabet", () => {
    const password = generatePassword();
    expect(password.length).toBeGreaterThanOrEqual(Math.max(PASSWORD_MIN_LENGTH, 20));
    expect(password.length).toBeLessThanOrEqual(PASSWORD_MAX_LENGTH);
    expect(password).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("returns a different password every time", () => {
    const passwords = new Set(Array.from({ length: 50 }, generatePassword));
    expect(passwords.size).toBe(50);
  });

  it("produces passwords that Better Auth's hasher round-trips", async () => {
    const password = generatePassword();
    const hash = await hashPassword(password);
    expect(await verifyPassword({ hash, password })).toBe(true);
    expect(await verifyPassword({ hash, password: generatePassword() })).toBe(false);
  });
});
