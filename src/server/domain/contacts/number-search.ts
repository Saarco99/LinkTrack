/**
 * What a search for part of a number looks for in stored ones: digits only,
 * without the 0 people dial at home. Null when the search is no number.
 */
export function numberSearchDigits(query: string): string | null {
  if (!/^[+\d\s()./-]+$/.test(query)) return null;
  const digits = query
    .replace("(0)", "")
    .replace(/\D/g, "")
    .replace(/^0+/, "")
    // Mexico's old 1, which stored numbers leave out.
    .replace(/^521(\d{10})$/, "52$1");
  return digits.length >= 4 ? digits : null;
}
