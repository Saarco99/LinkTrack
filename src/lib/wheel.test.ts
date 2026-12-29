import { describe, expect, it } from "vitest";
import { numbers, rowAt, typeDigit } from "./wheel";

describe("numbers", () => {
  it("counts from the first to the last, in steps", () => {
    expect(numbers(0, 3)).toEqual([0, 1, 2, 3]);
    expect(numbers(0, 55, 5)).toHaveLength(12);
    expect(numbers(4, 4)).toEqual([4]);
  });
});

describe("rowAt", () => {
  it("takes the nearest row and stays on the wheel", () => {
    expect(rowAt(0, 44, 60)).toBe(0);
    expect(rowAt(21, 44, 60)).toBe(0);
    expect(rowAt(23, 44, 60)).toBe(1);
    // A phone lets a list be pulled past its ends.
    expect(rowAt(-80, 44, 60)).toBe(0);
    expect(rowAt(9_999, 44, 60)).toBe(59);
  });
});

describe("typeDigit", () => {
  const type = (digits: string, values: readonly number[]) => {
    let typed = "";
    let value: number | null = null;
    for (const digit of digits) {
      const next = typeDigit(typed, digit, values);
      typed = next.typed;
      value = next.value ?? value;
    }
    return value;
  };

  it("joins digits to a number of the wheel", () => {
    expect(type("5", numbers(0, 59))).toBe(5);
    expect(type("15", numbers(0, 59))).toBe(15);
    expect(type("05", numbers(0, 59))).toBe(5);
    expect(type("45", numbers(0, 55, 5))).toBe(45);
  });

  it("starts again when the number is full or not on the wheel", () => {
    expect(type("159", numbers(0, 59))).toBe(9);
    expect(type("72", numbers(0, 59))).toBe(2);
    expect(typeDigit("", "4", numbers(0, 55, 5))).toEqual({ typed: "4", value: null });
  });
});
