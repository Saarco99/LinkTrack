import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import { user } from "@/server/db/schema";
import { DEFAULT_APPEARANCE } from "@/server/domain/app-theme";
import { getAppearance, saveAppearance } from "./appearance";

async function addUser(): Promise<string> {
  const [row] = await db()
    .insert(user)
    .values({ name: "Sam Example", email: `appearance-${randomUUID()}@example.com` })
    .returning({ id: user.id });
  if (!row) throw new Error("user fixture insert failed");
  return row.id;
}

describe("appearance", () => {
  it("starts at Studio with the pixel font, and keeps each person's choice to themselves", async () => {
    const [one, other] = [await addUser(), await addUser()];
    expect(await getAppearance(one)).toEqual(DEFAULT_APPEARANCE);

    await saveAppearance(one, { theme: "daylight", accent: "teal", pixelFont: false });
    expect(await getAppearance(one)).toEqual({
      theme: "daylight",
      accent: "teal",
      pixelFont: false,
    });
    expect(await getAppearance(other)).toEqual(DEFAULT_APPEARANCE);

    await saveAppearance(one, { theme: "contrast", accent: null, pixelFont: true });
    expect(await getAppearance(one)).toEqual({ theme: "contrast", accent: null, pixelFont: true });
  });

  it("falls back to the defaults for values this version does not know", async () => {
    const id = await addUser();
    await db()
      .update(user)
      .set({ appTheme: "neon", appAccent: "chartreuse" })
      .where(eq(user.id, id));
    expect(await getAppearance(id)).toEqual(DEFAULT_APPEARANCE);
  });

  it("gives the default for an account that is gone", async () => {
    expect(await getAppearance(randomUUID())).toEqual(DEFAULT_APPEARANCE);
  });
});
