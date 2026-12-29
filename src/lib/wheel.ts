/** The numbers from `first` to `last`, both included. */
export function numbers(first: number, last: number, step = 1): number[] {
  return Array.from({ length: Math.floor((last - first) / step) + 1 }, (_, i) => first + i * step);
}

/** Which row of a wheel is in the middle at this scroll position. */
export function rowAt(scrollTop: number, rowHeight: number, rows: number): number {
  return Math.min(rows - 1, Math.max(0, Math.round(scrollTop / rowHeight)));
}

/**
 * A digit typed on a wheel: "1" and then "5" picks 15. `typed` is what to
 * remember for the next digit, `value` what to pick now, or null for nothing.
 */
export function typeDigit(
  before: string,
  digit: string,
  values: readonly number[],
): { typed: string; value: number | null } {
  const longest = String(Math.max(...values)).length;
  const joined = `${before}${digit}`;
  // A number that is full, or cannot become one of the values, starts again.
  const typed =
    joined.length <= longest && values.some((value) => canBecome(joined, value)) ? joined : digit;
  return { typed, value: values.includes(Number(typed)) ? Number(typed) : null };
}

const canBecome = (typed: string, value: number) =>
  Number(typed) === value || String(value).startsWith(typed);
