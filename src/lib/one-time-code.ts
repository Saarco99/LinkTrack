/** What stands between the digits: "123 456", "123-456". */
const SEPARATORS = /[\s-]/g;
// Invisible marks for the writing direction, which some apps copy along.
const INVISIBLE = /\p{Cf}/gu;
// Six digits that are not a part of a longer number, such as a phone number.
const CODE_IN_TEXT = /(?<!\d[\s-]?)\d{3}[\s-]?\d{3}(?![\s-]?\d)/g;

/** The six digits when a text is a sign-in code and nothing else, or null. */
export function codeTyped(text: string): string | null {
  const digits = text.replace(INVISIBLE, "").replace(SEPARATORS, "");
  return /^[0-9]{6}$/.test(digits) ? digits : null;
}

/**
 * The sign-in code in what somebody copied, also with words around it. Null
 * when there is none, or more than one: then the person has to choose.
 */
export function codeIn(text: string): string | null {
  const alone = codeTyped(text);
  if (alone) return alone;
  const found = text.replace(INVISIBLE, "").match(CODE_IN_TEXT) ?? [];
  const codes = new Set(found.map((code) => code.replace(SEPARATORS, "")));
  return codes.size === 1 ? [...codes][0]! : null;
}
