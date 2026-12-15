import { BlockList, isIP } from "node:net";

// Loopback, private, link-local, carrier-grade NAT, multicast and reserved ranges.
const NON_PUBLIC = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  NON_PUBLIC.addSubnet(network, prefix, "ipv4");
}
// No ::ffff:0:0/96 rule: BlockList already checks IPv4-mapped addresses
// against the IPv4 rules above, and that rule would match every IPv4 address.
for (const [network, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  NON_PUBLIC.addSubnet(network, prefix, "ipv6");
}

const LOCAL_NAMES = /(^|\.)(localhost|local|internal|home\.arpa|lan)$/i;

/**
 * False for names and literal addresses that point inside the server's own
 * network. A guard for fetching links artists typed in; it does not resolve
 * names, so pair it with https and certificate checks, which an internal
 * service rarely passes for a public name.
 */
export function isPublicHostname(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (host === "" || LOCAL_NAMES.test(host)) return false;
  const version = isIP(host);
  if (version === 0) return host.includes(".");
  return !NON_PUBLIC.check(host, version === 4 ? "ipv4" : "ipv6");
}
