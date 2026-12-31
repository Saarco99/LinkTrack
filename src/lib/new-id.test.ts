import { expect, it } from "vitest";
import { z } from "zod";
import { newId } from "./new-id";

it("makes ids that the server takes, and never the same one", () => {
  const ids = Array.from({ length: 200 }, newId);
  for (const id of ids) expect(z.uuidv4().safeParse(id).success, id).toBe(true);
  expect(new Set(ids).size).toBe(ids.length);
});
