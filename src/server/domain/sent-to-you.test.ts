import { expect, it } from "vitest";
import { generateListenToken, isListenTokenFormat } from "@/server/crypto/tokens";
import { linkIdOfSentKey, sentKeyOf } from "./sent-to-you";

const ID = "0b7c1f4e-7a53-4d0e-9a51-3c2f6f1f8a90";

it("reads its own keys and nothing else", () => {
  expect(linkIdOfSentKey(sentKeyOf(ID))).toBe(ID);
  for (const other of [ID, `~${ID}x`, `~${ID.toUpperCase()}`, "~", "", `~~${ID}`, `~${ID}\n`]) {
    expect(linkIdOfSentKey(other)).toBeNull();
  }
});

it("never mixes with a listening token", () => {
  expect(isListenTokenFormat(sentKeyOf(ID))).toBe(false);
  expect(linkIdOfSentKey(generateListenToken().token)).toBeNull();
});
