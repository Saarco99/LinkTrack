import { describe, expect, it } from "vitest";
import { pgConstraintName, pgErrorCode, PG_UNIQUE_VIOLATION } from "./errors";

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

describe("pgConstraintName", () => {
  it("reads the constraint from the driver error, wrapped or not", () => {
    const driverError = { code: PG_UNIQUE_VIOLATION, constraint: "contact_email_key" };
    expect(pgConstraintName(driverError)).toBe("contact_email_key");
    expect(pgConstraintName(new Error("wrapped", { cause: driverError }))).toBe(
      "contact_email_key",
    );
  });

  it("is undefined without a driver error or a constraint", () => {
    expect(pgConstraintName({ code: PG_UNIQUE_VIOLATION })).toBeUndefined();
    expect(pgConstraintName({ constraint: "no_sqlstate" })).toBeUndefined();
    expect(pgConstraintName(new Error("plain"))).toBeUndefined();
  });
});
