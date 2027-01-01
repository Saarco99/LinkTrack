import { createPublicKey, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createPushDevice } from "@tests/support/push-device";
import {
  areDeviceKeys,
  createSigningKeys,
  encryptForDevice,
  signForService,
  topicFor,
} from "./web-push";

const bytes = (value: string) => Buffer.from(value, "base64url");

// RFC 8291, section 5 and appendix A.
const RFC_DEVICE = {
  p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
};
const RFC_TEXT = "When I grow up, I want to be a watermelon";
const RFC_BODY =
  "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml" +
  "mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT" +
  "pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN";

describe("encryption for a device", () => {
  it("gives the bytes of the example in RFC 8291", () => {
    const body = encryptForDevice(RFC_TEXT, RFC_DEVICE, {
      salt: bytes("DGv6ra1nlYgDCS1FRnbzlw"),
      senderKey: bytes("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"),
      padTo: 0,
    });
    expect(body.toString("base64url")).toBe(RFC_BODY);
    expect(body).toHaveLength(144);
  });

  it("is read by the device alone, and reads the RFC's example the same way", () => {
    const rfc = createPushDevice(
      bytes("q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94"),
      bytes(RFC_DEVICE.auth),
    );
    expect(rfc.keys).toEqual(RFC_DEVICE);
    expect(rfc.decrypt(bytes(RFC_BODY))).toBe(RFC_TEXT);

    const device = createPushDevice();
    const body = encryptForDevice("2 Leute ♥", device.keys);
    expect(device.decrypt(body)).toBe("2 Leute ♥");
    expect(() => createPushDevice().decrypt(body)).toThrow();
  });

  it("never has the same bytes, and always the same length", () => {
    const { keys } = createPushDevice();
    const short = encryptForDevice("a", keys);
    expect(encryptForDevice("a", keys)).not.toEqual(short);
    expect(encryptForDevice("a much longer text", keys)).toHaveLength(short.length);
    expect(() => encryptForDevice("a".repeat(4080), keys)).toThrow(RangeError);
  });

  it("knows keys that it cannot use", () => {
    const { keys } = createPushDevice();
    expect(areDeviceKeys(keys)).toBe(true);
    expect(areDeviceKeys(RFC_DEVICE)).toBe(true);
    const offTheCurve = bytes(keys.p256dh);
    offTheCurve[64]! ^= 1;
    for (const p256dh of ["", "not base64!", "AAAA", offTheCurve.toString("base64url")]) {
      expect(areDeviceKeys({ ...keys, p256dh }), p256dh).toBe(false);
    }
    expect(areDeviceKeys({ ...keys, auth: "AAAA" })).toBe(false);
  });
});

/** What a service checks (RFC 8292, section 2). */
function readHeader(header: string) {
  const [, token = "", key = ""] = /^vapid t=([\w.-]+), k=([\w-]+)$/.exec(header) ?? [];
  const [head = "", claims = "", signature = ""] = token.split(".");
  const point = bytes(key);
  const publicKey = createPublicKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      x: point.subarray(1, 33).toString("base64url"),
      y: point.subarray(33).toString("base64url"),
    },
  });
  return {
    head: JSON.parse(bytes(head).toString()) as unknown,
    claims: JSON.parse(bytes(claims).toString()) as unknown,
    valid: verify(
      "sha256",
      Buffer.from(`${head}.${claims}`),
      { key: publicKey, dsaEncoding: "ieee-p1363" },
      bytes(signature),
    ),
  };
}

describe("the signature", () => {
  it("is checked here as RFC 8292 means it: its own example passes", () => {
    const example =
      "vapid t=eyJ0eXAiOiJKV1QiLCJhbGciOiJFUzI1NiJ9.eyJhdWQiOiJodHRwczovL3" +
      "B1c2guZXhhbXBsZS5uZXQiLCJleHAiOjE0NTM1MjM3NjgsInN1YiI6Im1ha" +
      "Wx0bzpwdXNoQGV4YW1wbGUuY29tIn0.i3CYb7t4xfxCDquptFOepC9GAu_H" +
      "LGkMlMuCGSK2rpiUfnK9ojFwDXb1JrErtmysazNjjvW2L9OkSSHzvoD1oA, " +
      "k=BA1Hxzyi1RUM1b5wjxsn7nGxAszw2u61m164i3MrAIxHF6YK5h4SDYic-dRuU_RCPCfA5aq9ojSwk5Y2EmClBPs";
    expect(readHeader(example)).toMatchObject({
      valid: true,
      claims: { aud: "https://push.example.net" },
    });
  });

  it("names the service, us, and an end within 12 hours", () => {
    const now = new Date("2026-12-31T12:00:00Z");
    const keys = createSigningKeys();
    const origin = "https://web.push.apple.com";
    const header = signForService(keys, { origin, contact: "https://linktrack.example", now });
    expect(header.endsWith(`, k=${keys.publicKey}`)).toBe(true);
    expect(readHeader(header)).toEqual({
      valid: true,
      head: { typ: "JWT", alg: "ES256" },
      claims: {
        aud: origin,
        exp: Date.parse("2027-01-01T00:00:00Z") / 1000,
        sub: "https://linktrack.example",
      },
    });
    const without = readHeader(signForService(keys, { origin, contact: null, now }));
    expect(without.claims).not.toHaveProperty("sub");
  });

  it("works with every key it makes", () => {
    for (let index = 0; index < 300; index += 1) {
      const keys = createSigningKeys();
      expect(bytes(keys.privateKey)).toHaveLength(32);
      const place = { origin: "https://push.example.net", contact: null, now: new Date() };
      expect(readHeader(signForService(keys, place)).valid).toBe(true);
    }
  });
});

it("gives each kind a topic that says nothing to the service", () => {
  const { keys } = createPushDevice();
  const topic = topicFor("plays", keys);
  expect(topic).toMatch(/^[A-Za-z0-9_-]{32}$/);
  expect(topicFor("plays", keys)).toBe(topic);
  expect(topicFor("pool", keys)).not.toBe(topic);
  expect(topicFor("plays", createPushDevice().keys)).not.toBe(topic);
});
