import { describe, expect, it } from "vitest";
import { clientIpFrom } from "./client-ip";

const withForwarded = (value: string) => new Headers({ "x-forwarded-for": value });

describe("clientIpFrom", () => {
  it("takes the last hop, which the nearest proxy wrote", () => {
    expect(clientIpFrom(withForwarded("203.0.113.9"))).toBe("203.0.113.9");
    expect(clientIpFrom(withForwarded("198.51.100.1, 203.0.113.9"))).toBe("203.0.113.9");
    expect(clientIpFrom(withForwarded("2001:db8::1"))).toBe("2001:db8::1");
  });

  it("unwraps IPv4 addresses mapped into IPv6 by the socket", () => {
    expect(clientIpFrom(withForwarded("::ffff:127.0.0.1"))).toBe("127.0.0.1");
  });

  it("returns null without a usable address", () => {
    expect(clientIpFrom(new Headers())).toBeNull();
    expect(clientIpFrom(withForwarded("not-an-ip"))).toBeNull();
    expect(clientIpFrom(withForwarded("203.0.113.9, "))).toBeNull();
  });
});
