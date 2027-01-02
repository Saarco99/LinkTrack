import { describe, expect, it } from "vitest";
import { generateListenToken } from "@/server/crypto/tokens";
import { isPrivateLink, linkProblemIn, mayBePrivate, withoutPrivateLinks } from "./private-links";

const PRIVATE = [
  "https://soundcloud.com/nova-lights/night-drive/s-SeCrEt42",
  "https://m.soundcloud.com/nova-lights/sets/promo/s-SeCrEt42?si=1",
  "https://soundcloud.com/nova-lights/night-drive?secret_token=s-SeCrEt42",
  "https://api.soundcloud.com/tracks/42?secret_token=s-SeCrEt42",
  "https://w.soundcloud.com/player/?url=https%3A//soundcloud.com/nova-lights/night-drive/s-SeCrEt42",
  "https://w.soundcloud.com/player/?url=https%3A//api.soundcloud.com/tracks/42%3Fsecret_token%3Ds-SeCrEt42",
  "https://www.dropbox.com/scl/fi/abc/night-drive.wav?rlkey=key",
  "https://www.dropbox.com/s/abc/Night%20Drive.MP3",
  "https://dl.dropboxusercontent.com/scl/fi/abc/night-drive.flac",
  "https://app.example.com/l/AbCdEfGhIjKlMnOpQrStUg",
  "https://app.example.com/c/AbCdEfGhIjKlMnOpQrStUg?from=mail",
  "https://app.example.com/r/AbCdEfGhIjKlMnOpQrStUg/",
  "https://app.example.com/join/AbCdEfGhIjKlMnOpQrStUg#x",
  // The same pages and files, written in another way.
  "https://soundcloud.com./nova-lights/night-drive/s-SeCrEt42",
  "https://soundcloud.com/nova-lights/night-drive/s%2DSeCrEt42",
  "https://soundcloud.com/nova-lights/night-drive/s-SeCrEt42).",
  "https://soundcloud.com/nova-lights/night-drive?in=nova-lights/sets/promo/s-SeCrEt42",
  "https://w.soundcloud.com/player/?url=soundcloud%3Atracks%3A42%3Fsecret_token%3Ds-SeCrEt42",
  "https://www.dropbox.com/s/abc/night-drive.wav/?dl=1",
  "https://www.dropbox.com/scl/fo/abc/promo?rlkey=key&preview=Night+Drive.wav",
  "https://app.example.com//l/AbCdEfGhIjKlMnOpQrStUg",
  "https://app.example.com/%6C/AbCdEfGhIjKl%2DnOpQrStUg",
  "https://app.example.com/l/AbCdEfGhIjKlMnOpQrStUg.",
  "https://app.example.com/music/l/AbCdEfGhIjKlMnOpQrStUg",
  "https://w.soundcloud.com/player/?url=soundcloud.com/nova-lights/night-drive/s-SeCrEt42",
  // Google and Instagram put the address of a link into one of their own.
  "https://www.google.com/url?q=https://soundcloud.com/nova-lights/night-drive/s-SeCrEt42&sa=D",
  "https://l.instagram.com/?u=https%3A%2F%2Fapp.example.com%2Fl%2FAbCdEfGhIjKlMnOpQrStUg&e=x",
];
/** Nobody can tell from these what they open. */
const UNCLEAR = [
  "https://on.soundcloud.com/AbC123",
  "https://www.dropbox.com/scl/fo/abc/press-photos?rlkey=key",
  "https://www.dropbox.com/scl/fo/abc/press-photos?rlkey=key&preview=nova.jpg",
];
const PUBLIC = [
  "https://soundcloud.com/nova-lights",
  "https://soundcloud.com/nova-lights/night-drive?si=1",
  // Names that begin like a secret.
  "https://soundcloud.com/s-tone/night-drive",
  "https://soundcloud.com/nova-lights/s-bahn",
  "https://soundcloud.com/nova-lights/sets/s-sides",
  "https://soundcloud.com/nova-lights/night-drive?in=s-tone/sets/s-sides",
  "https://soundcloud.com/nova-lights/50%-off",
  "https://www.google.com/url?q=https://soundcloud.com/nova-lights/night-drive",
  "https://notsoundcloud.com/a/b/s-SeCrEt42",
  "https://www.mixcloud.com/mara-example/late-night/",
  "https://radio.example.com/l/listings",
  // Names as long as a token, at sites with the same paths.
  "https://www.youtube.com/c/NovaLightsOfficialShow",
  "https://www.patreon.com/c/NovaLightsOfficialShow",
  "https://nova-lights.gumroad.com/l/vintage-synth-sampling",
  "https://radio.example.com/c/late-night-sessions-01",
  "https://app.example.com/blog/c/AbCdEfGhIjKlMnOpQrStUv",
];

describe("a link that opens something private", () => {
  it.each(PRIVATE)("is %s", (url) => {
    expect(isPrivateLink(url)).toBe(true);
    expect(mayBePrivate(url)).toBe(true);
  });

  it.each(UNCLEAR)("may be %s", (url) => {
    expect(isPrivateLink(url)).toBe(false);
    expect(mayBePrivate(url)).toBe(true);
  });

  it.each([...PUBLIC, "no link at all", ""])("is not %s", (url) => {
    expect(isPrivateLink(url)).toBe(false);
    expect(mayBePrivate(url)).toBe(false);
  });

  it("is every page with a token that LinkTrack makes", () => {
    for (let index = 0; index < 500; index++) {
      const url = `https://app.example.com/l/${generateListenToken().token}`;
      expect(isPrivateLink(url), url).toBe(true);
    }
  });
});

describe("a text with a private link in it", () => {
  const secret = "soundcloud.com/nova-lights/night-drive/s-SeCrEt42";

  it.each([
    `New: https://${secret}`,
    `New (${secret}), out soon.`,
    `Listen here:\nhttps://www.${secret}!`,
    `mixcloud.com/nova-lights,https://${secret}`,
    `mixcloud.com/nova-lights,${secret}`,
    "soundcloud.com:443/nova-lights/night-drive/s-SeCrEt42",
    "_https://app.example.com/l/AbCdEfGhIjKlMnOpQrStUg_",
    "(https://www.dropbox.com/s/abc/night-drive.wav)",
    "Out now: dropbox.com/s/abc/night-drive.wav.",
    "https://www.dropbox.com/s/abc/night-drive.wav, out soon",
    "https://w.soundcloud.com/player/?url=https://api.soundcloud.com/tracks/42&secret_token=s-SeCrEt42",
  ])("is found in %j", (text) => {
    expect(linkProblemIn(text)).toBe("privateLink");
    expect(withoutPrivateLinks(text)).not.toMatch(/SeCrEt42|AbCdEfGh|night-drive/);
  });

  it("has a word of its own for a short link, which hides what it opens", () => {
    expect(linkProblemIn("Listen: https://on.soundcloud.com/AbC123.")).toBe("shortLink");
    expect(linkProblemIn(`on.soundcloud.com/AbC123 and ${secret}`)).toBe("privateLink");
    expect(withoutPrivateLinks("Listen: https://on.soundcloud.com/AbC123 now")).toBe("Listen: now");
  });

  it("keeps the other words and lines when the link is taken out", () => {
    expect(withoutPrivateLinks(`Techno.\nNew: https://${secret}\n\nBookings below.`)).toBe(
      "Techno.\nNew:\n\nBookings below.",
    );
    expect(withoutPrivateLinks(secret)).toBe("");
  });

  it.each([
    "Techno from Rotterdam. Out 1/2/2027, s-SeCrEt42.",
    "Mixes on soundcloud.com/nova-lights, bookings@example.com",
    "",
    "Two  spaces stay, soundcloud.com/nova-lights, https://example.com/a.",
  ])("is not in %j", (text) => {
    expect(linkProblemIn(text)).toBeNull();
    expect(withoutPrivateLinks(text)).toBe(text);
  });
});
