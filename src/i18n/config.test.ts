import { describe, expect, it } from "vitest";
import { getDirection, locales } from "@/i18n/config";
import en from "@/i18n/messages/en.json";

describe("getDirection", () => {
  it.each(["he", "he-IL", "iw", "ar-EG", "fa", "ur_PK"])("returns rtl for %s", (locale) => {
    expect(getDirection(locale)).toBe("rtl");
  });

  it.each(["en", "en-US", "de", "fr-CA", ""])("returns ltr for %s", (locale) => {
    expect(getDirection(locale)).toBe("ltr");
  });
});

describe("messages", () => {
  it("has a message file for every configured locale", async () => {
    for (const locale of locales) {
      await expect(import(`./messages/${locale}.json`)).resolves.toBeDefined();
    }
  });

  it("has no empty strings in the English messages", () => {
    const empty: string[] = [];
    const walk = (node: unknown, path: string) => {
      if (typeof node === "string") {
        if (node.trim() === "") empty.push(path);
      } else if (node && typeof node === "object") {
        for (const [key, value] of Object.entries(node)) walk(value, path ? `${path}.${key}` : key);
      }
    };
    walk(en, "");
    expect(empty).toEqual([]);
  });
});
