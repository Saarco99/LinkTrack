import { describe, expect, it } from "vitest";
import { createKeyring, MasterKey } from "./keyring";

const keyA = Buffer.alloc(32, 1).toString("base64");
const keyB = Buffer.alloc(32, 2).toString("base64");

describe("MasterKey", () => {
  it("has a short, stable id that does not reveal the key", () => {
    const first = new MasterKey(keyA);
    expect(first.id).toMatch(/^[A-Za-z0-9_-]{8}$/);
    expect(new MasterKey(keyA).id).toBe(first.id);
    expect(new MasterKey(keyB).id).not.toBe(first.id);
    expect(keyA).not.toContain(first.id);
  });

  it("derives different sub-keys per purpose and per master key", () => {
    const a = new MasterKey(keyA);
    const b = new MasterKey(keyB);
    expect(a.derive("one")).toHaveLength(32);
    expect(a.derive("one").equals(a.derive("one"))).toBe(true);
    expect(a.derive("one").equals(a.derive("two"))).toBe(false);
    expect(a.derive("one").equals(b.derive("one"))).toBe(false);
  });

  it("refuses keys that are not 32 bytes", () => {
    expect(() => new MasterKey(Buffer.alloc(16).toString("base64"))).toThrow(/32 bytes/);
  });
});

describe("createKeyring", () => {
  it("puts the current key first and finds every key by id", () => {
    const ring = createKeyring(keyB, [keyA]);
    expect(ring.current.id).toBe(new MasterKey(keyB).id);
    expect(ring.all.map((key) => key.id)).toEqual([new MasterKey(keyB).id, new MasterKey(keyA).id]);
    expect(ring.byId(new MasterKey(keyA).id)).toBeDefined();
    expect(ring.byId("unknown0")).toBeUndefined();
  });

  it("ignores a previous key that repeats the current one", () => {
    expect(createKeyring(keyA, [keyA, keyA]).all).toHaveLength(1);
  });
});
