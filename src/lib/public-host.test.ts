import { describe, expect, it } from "vitest";
import { isPublicHostname } from "./public-host";

describe("isPublicHostname", () => {
  it("accepts public names and addresses", () => {
    for (const host of [
      "i1.sndcdn.com",
      "example.com",
      "203.0.113.9",
      "[2001:db8::1]",
      "8.8.8.8",
    ]) {
      expect(isPublicHostname(host)).toBe(true);
    }
  });

  it("refuses local names and internal addresses", () => {
    for (const host of [
      "localhost",
      "db.localhost",
      "printer.local",
      "metadata.internal",
      "intranet",
      "127.0.0.1",
      "10.1.2.3",
      "172.20.0.5",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "[::1]",
      "[fd00::1]",
      "[fe80::1]",
      "[::ffff:127.0.0.1]",
      "",
    ]) {
      expect(isPublicHostname(host), host).toBe(false);
    }
  });
});
