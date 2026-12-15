import { describe, expect, it } from "vitest";
import { pgErrorCode, PG_UNIQUE_VIOLATION } from "./errors";

describe("pgErrorCode", () => {
  it("reads the SQLSTATE from the error or its cause", () => {
    expect(pgErrorCode({ code: PG_UNIQUE_VIOLATION })).toBe(PG_UNIQUE_VIOLATION);
    expect(pgErrorCode(new Error("wrapped", { cause: { code: "23503" } }))).toBe("23503");
  });

  it("ignores non-SQLSTATE codes and non-errors", () => {
    expect(pgErrorCode({ code: "ECONNREFUSED" })).toBeUndefined();
    expect(pgErrorCode(new Error("plain"))).toBeUndefined();
    expect(pgErrorCode(undefined)).toBeUndefined();
    expect(pgErrorCode("23505")).toBeUndefined();
  });
});
