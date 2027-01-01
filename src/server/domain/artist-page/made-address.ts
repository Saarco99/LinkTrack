import { ADDRESS_MAX, addressProblem } from "./address";

/*
 * The address LinkTrack gives a page to start with: the artist's name and a
 * number, as in "nova-lights-4827". It needs no thinking, and it leaves the
 * short names to people who choose them.
 */

/** Letters that do not come apart into a Latin letter and a mark. */
const SPELLED: Record<string, string> = {
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ø: "o",
  đ: "d",
  ð: "d",
  þ: "th",
  ł: "l",
  ħ: "h",
  ı: "i",
};
/** For a name without Latin letters, and for one that nobody may have. */
const WITHOUT_A_NAME = "artist";

/** The name in the letters of an address, short enough for the number after it. */
function stemOf(name: string, room: number): string {
  const letters = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[ßæœøđðþłħı]/g, (letter) => SPELLED[letter] ?? "")
    .replace(/['’]/g, "");
  return letters
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-/, "")
    .slice(0, room)
    .replace(/-$/, "");
}

/** An address that may be taken, but is never one that is refused. */
export function addressFromName(name: string, number: number): string {
  const end = `-${number}`;
  const made = stemOf(name, ADDRESS_MAX - end.length) + end;
  return addressProblem(made) === null ? made : WITHOUT_A_NAME + end;
}
