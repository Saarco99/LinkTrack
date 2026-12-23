import { describe, expect, it } from "vitest";
import { generateListenToken } from "@/server/crypto/tokens";
import {
  CATALOG_LINK_PLACEHOLDER,
  catalogPageUrl,
  LISTEN_LINK_MASK,
  LISTEN_LINK_PLACEHOLDER,
  MERGE_FIELDS,
  SOUNDCLOUD_LINK_PLACEHOLDER,
  deriveFirstName,
  findUntrackedLinks,
  isBodyOnlyField,
  listenPageUrl,
  parseTemplate,
  renderForDelivery,
  renderForStorage,
  renderPreview,
  templateSegments,
  withCatalog,
  type DeliverableBody,
  type MergeData,
  type StoredBody,
} from "./merge-fields";

const APP_URL = "https://promo.example.com";

const data: MergeData = {
  recipient: { name: "Noa Levi", alias: "DJ Noa" },
  artist: { displayName: "Lumen Drift", signature: "Lumen Drift\nlumendrift.example.com" },
  track: {
    title: "Night Harbor",
    version: "Extended Mix",
    bpm: 124,
    musicalKey: "8A",
    genre: "Melodic House",
    highlightSeconds: 95,
  },
};

function withRecipient(recipient: MergeData["recipient"]): MergeData {
  return { ...data, recipient };
}

function stored(body: string, subject: string | null = null) {
  const result = renderForStorage({ subject, body }, data);
  if (!result.ok) throw new Error(`expected a rendered message, got ${result.error}`);
  return result;
}

describe("parseTemplate", () => {
  it("lists each field once, in order of first use", () => {
    const result = parseTemplate(
      "Hi {{first_name}}, {{track}} by {{artist}}. Thanks {{first_name}}! {{listen_link}}",
      "body",
    );
    expect(result).toEqual({
      fields: ["first_name", "track", "artist", "listen_link"],
      issues: [],
    });
  });

  it("tolerates whitespace inside the braces", () => {
    expect(parseTemplate("{{ first_name }} {{artist }} {{\ttrack\t}}", "body")).toEqual({
      fields: ["first_name", "artist", "track"],
      issues: [],
    });
  });

  it("knows every documented field", () => {
    const body = MERGE_FIELDS.map((field) => `{{${field}}}`).join(" ");
    expect(parseTemplate(body, "body")).toEqual({ fields: [...MERGE_FIELDS], issues: [] });
  });

  it("reports unknown fields with their name and position", () => {
    expect(parseTemplate("Hi {{frist_name}}!", "body").issues).toEqual([
      { code: "unknown_field", field: "frist_name", start: 3, end: 17 },
    ]);
  });

  it("matches field names exactly, so a capitalised name is unknown", () => {
    expect(parseTemplate("{{First_Name}}", "body").issues).toEqual([
      { code: "unknown_field", field: "First_Name", start: 0, end: 14 },
    ]);
  });

  it("reports an empty field", () => {
    expect(parseTemplate("Hi {{ }}", "body").issues).toEqual([
      { code: "empty_field", start: 3, end: 8 },
    ]);
  });

  it("reports opening braces that are never closed", () => {
    expect(parseTemplate("Hi {{first_name, how are you?", "body")).toEqual({
      fields: [],
      issues: [{ code: "unclosed_braces", start: 3, end: 5 }],
    });
  });

  it("reports an unclosed field even when a later field closes", () => {
    expect(parseTemplate("Hi {{first_name, {{artist}} here", "body")).toEqual({
      fields: ["artist"],
      issues: [{ code: "unclosed_braces", start: 3, end: 5 }],
    });
  });

  it("reports closing braces without an opening", () => {
    expect(parseTemplate("Hi first_name}}", "body").issues).toEqual([
      { code: "stray_closing_braces", start: 13, end: 15 },
    ]);
    expect(parseTemplate("Hi {first_name}}", "body").issues).toEqual([
      { code: "stray_closing_braces", start: 14, end: 16 },
    ]);
  });

  it("reports a known field written with single braces", () => {
    expect(parseTemplate("Hi {first_name} and { artist }", "body").issues).toEqual([
      { code: "single_braces", field: "first_name", start: 3, end: 15 },
      { code: "single_braces", field: "artist", start: 20, end: 30 },
    ]);
  });

  it("leaves ordinary single braces alone", () => {
    expect(parseTemplate("Mood: {late night}", "body").issues).toEqual([]);
  });

  it("does not accept triple braces as a field", () => {
    expect(parseTemplate("{{{first_name}}}", "body").issues).toEqual([
      { code: "unknown_field", field: "{first_name", start: 0, end: 15 },
    ]);
  });

  it("keeps the signature and the listening link out of the subject", () => {
    expect(parseTemplate("{{track}} {{listen_link}} {{signature}}", "subject").issues).toEqual([
      { code: "body_only_field", field: "listen_link", start: 10, end: 25 },
      { code: "body_only_field", field: "signature", start: 26, end: 39 },
    ]);
    expect(parseTemplate("{{listen_link}}\n{{signature}}", "body").issues).toEqual([]);
  });

  it("reports every kind of line break in the subject, and allows them in the body", () => {
    expect(parseTemplate("a\r\nb\nc\u2028d", "subject").issues).toEqual([
      { code: "line_break_in_subject", start: 1, end: 3 },
      { code: "line_break_in_subject", start: 4, end: 5 },
      { code: "line_break_in_subject", start: 6, end: 7 },
    ]);
    expect(parseTemplate("a\r\nb\nc", "body").issues).toEqual([]);
  });

  it("reports a pasted listening link, real or masked", () => {
    const { token } = generateListenToken();
    const real = `Listen: ${listenPageUrl(APP_URL, token)} thanks`;
    expect(parseTemplate(real, "body").issues).toEqual([
      { code: "listen_url_in_text", start: 33, end: 58 },
    ]);
    const masked = `Listen: ${listenPageUrl(APP_URL, LISTEN_LINK_MASK)}`;
    expect(parseTemplate(masked, "body").issues).toEqual([
      { code: "listen_url_in_text", start: 33, end: 44 },
    ]);
  });

  it("does not mistake other links for listening links", () => {
    const body =
      "https://soundcloud.com/lumen-drift/night-harbor/s-AbC123 " +
      "https://www.dropbox.com/scl/fi/abcdefghijklmnopqrstuv/x.wav?rlkey=k&dl=0";
    expect(parseTemplate(body, "body").issues).toEqual([]);
  });

  it("counts positions in UTF-16 units, like a textarea, across emoji and Hebrew", () => {
    expect(parseTemplate("🎧 שלום {{frist}}", "body").issues).toEqual([
      { code: "unknown_field", field: "frist", start: 8, end: 17 },
    ]);
  });

  it("orders issues by position", () => {
    const codes = parseTemplate("}} {{nope}} {first_name} {{", "body").issues.map((i) => i.code);
    expect(codes).toEqual([
      "stray_closing_braces",
      "unknown_field",
      "single_braces",
      "unclosed_braces",
    ]);
  });
});

describe("{{soundcloud_link}}", () => {
  const withSoundCloud = (hasSoundCloudLink: boolean | undefined): MergeData => ({
    ...data,
    track: { ...data.track, hasSoundCloudLink },
  });

  it("is a body-only field", () => {
    expect(parseTemplate("{{soundcloud_link}}", "subject").issues).toEqual([
      { code: "body_only_field", field: "soundcloud_link", start: 0, end: 19 },
    ]);
    expect(parseTemplate("{{soundcloud_link}}", "body")).toEqual({
      fields: ["soundcloud_link"],
      issues: [],
    });
  });

  it("is an issue when the track has no SoundCloud link", () => {
    expect(
      parseTemplate("Or on SoundCloud: {{soundcloud_link}}", "body", { soundcloudLink: false })
        .issues,
    ).toEqual([{ code: "soundcloud_link_unavailable", start: 18, end: 37 }]);
    expect(parseTemplate("{{soundcloud_link}}", "body", { soundcloudLink: true }).issues).toEqual(
      [],
    );
  });

  it("stays a placeholder in storage, next to the listening link", () => {
    const result = renderForStorage(
      { subject: null, body: "{{listen_link}}\n{{soundcloud_link}}" },
      withSoundCloud(true),
    );
    expect(result).toEqual({
      ok: true,
      subject: null,
      body: `${LISTEN_LINK_PLACEHOLDER}\n${SOUNDCLOUD_LINK_PLACEHOLDER}`,
    });
  });

  it("refuses to store it for a track without a SoundCloud link", () => {
    expect(
      renderForStorage({ subject: null, body: "{{soundcloud_link}}" }, withSoundCloud(false)),
    ).toEqual({
      ok: false,
      error: "invalid_template",
      subjectIssues: [],
      bodyIssues: [{ code: "soundcloud_link_unavailable", start: 0, end: 19 }],
    });
  });

  it("is accepted when the track is not known (presets, follow-ups)", () => {
    expect(
      renderForStorage({ subject: null, body: "{{soundcloud_link}}" }, withSoundCloud(undefined))
        .ok,
    ).toBe(true);
  });

  it("is masked in the preview like the listening link", () => {
    expect(
      renderPreview(`${LISTEN_LINK_PLACEHOLDER} ${SOUNDCLOUD_LINK_PLACEHOLDER}`, APP_URL),
    ).toEqual({
      ok: true,
      body: `${APP_URL}/l/${LISTEN_LINK_MASK} ${APP_URL}/l/${LISTEN_LINK_MASK}/soundcloud`,
    });
  });

  it("gets the same token as the listening link at delivery", () => {
    const { token } = generateListenToken();
    const url = listenPageUrl(APP_URL, token);
    expect(
      renderForDelivery(`${LISTEN_LINK_PLACEHOLDER}\n${SOUNDCLOUD_LINK_PLACEHOLDER}`, url),
    ).toEqual({ ok: true, body: `${url}\n${url}/soundcloud` });
    expect(renderForDelivery(SOUNDCLOUD_LINK_PLACEHOLDER, url)).toEqual({
      ok: true,
      body: `${APP_URL}/l/${token}/soundcloud`,
    });
  });

  it("reports a pasted SoundCloud hand-off link like a pasted listening link", () => {
    const { token } = generateListenToken();
    expect(parseTemplate(`${APP_URL}/l/${token}/soundcloud`, "body").issues).toMatchObject([
      { code: "listen_url_in_text" },
    ]);
  });
});

describe("a campaign that sends a release", () => {
  const release: MergeData = {
    ...data,
    track: { title: "Harbour Lights EP", isRelease: true, hasSoundCloudLink: false },
  };

  it("names each field about one track, where it is, instead of asking for a value", () => {
    expect(
      parseTemplate("{{track}} ({{bpm}} BPM, {{key}})", "subject", { release: true }).issues,
    ).toEqual([
      { code: "track_field_in_release", field: "bpm", start: 11, end: 18 },
      { code: "track_field_in_release", field: "key", start: 24, end: 31 },
    ]);
    expect(
      parseTemplate("Best bit at {{best_moment}}: {{soundcloud_link}}", "body", {
        release: true,
        soundcloudLink: false,
      }).issues,
    ).toEqual([
      { code: "track_field_in_release", field: "best_moment", start: 12, end: 27 },
      { code: "track_field_in_release", field: "soundcloud_link", start: 29, end: 48 },
    ]);
  });

  it("accepts the release's own fields", () => {
    expect(
      parseTemplate("{{track}} / {{track_title}} by {{artist}}: {{listen_link}}", "body", {
        release: true,
      }).issues,
    ).toEqual([]);
  });

  it("refuses to store a track's field, saying where it is", () => {
    expect(
      renderForStorage({ subject: "{{track}}", body: "{{genre}} {{listen_link}}" }, release),
    ).toEqual({
      ok: false,
      error: "invalid_template",
      subjectIssues: [],
      bodyIssues: [{ code: "track_field_in_release", field: "genre", start: 0, end: 9 }],
    });
    expect(
      renderForStorage(
        { subject: "{{track}} for {{first_name}}", body: "{{listen_link}}" },
        release,
      ),
    ).toEqual({
      ok: true,
      subject: "Harbour Lights EP for Noa",
      body: LISTEN_LINK_PLACEHOLDER,
    });
  });
});

describe("findUntrackedLinks", () => {
  it("finds SoundCloud and Dropbox links typed by hand, with or without a scheme", () => {
    const text = [
      "Private: https://soundcloud.com/lumen-drift/night-harbor/s-AbCd1234",
      "Short: on.soundcloud.com/xYz12",
      "File: www.dropbox.com/scl/fi/abc/night.wav?rlkey=k&dl=0.",
    ].join("\n");
    const found = findUntrackedLinks(text).map(({ start, end }) => text.slice(start, end));
    expect(found).toEqual([
      "https://soundcloud.com/lumen-drift/night-harbor/s-AbCd1234",
      "on.soundcloud.com/xYz12",
      "www.dropbox.com/scl/fi/abc/night.wav?rlkey=k&dl=0.",
    ]);
  });

  it("leaves the merge fields, other sites and a bare mention alone", () => {
    expect(
      findUntrackedLinks(
        "{{soundcloud_link}} {{listen_link}} https://notsoundcloud.com/a find me on soundcloud.com " +
          "mail@soundcloud.com/x https://example.com/soundcloud.com/x",
      ),
    ).toEqual([]);
  });
});

describe("deriveFirstName", () => {
  it("takes the first word of the name", () => {
    expect(deriveFirstName({ name: "Noa Levi" })).toBe("Noa");
  });

  it("ignores extra, non-breaking and leading byte-order-mark whitespace", () => {
    expect(deriveFirstName({ name: "   Noa    Levi  " })).toBe("Noa");
    expect(deriveFirstName({ name: "Noa\u00A0Levi" })).toBe("Noa");
    expect(deriveFirstName({ name: "Noa\tLevi" })).toBe("Noa");
    expect(deriveFirstName({ name: "\uFEFFNoa Levi" })).toBe("Noa");
  });

  it("keeps a single name and a hyphenated first name whole", () => {
    expect(deriveFirstName({ name: "Kalima" })).toBe("Kalima");
    expect(deriveFirstName({ name: "Jean-Marc Dubois" })).toBe("Jean-Marc");
  });

  it("prefers the real name over the alias", () => {
    expect(deriveFirstName({ name: "Noa Levi", alias: "DJ Noa" })).toBe("Noa");
  });

  it("uses the whole alias when there is no name", () => {
    expect(deriveFirstName({ name: "", alias: "Velvet Static" })).toBe("Velvet Static");
    expect(deriveFirstName({ name: "   ", alias: " Velvet  Static " })).toBe("Velvet Static");
  });

  it("uses the whole alias when the name is only the alias", () => {
    expect(deriveFirstName({ name: "velvet static", alias: "Velvet Static" })).toBe(
      "Velvet Static",
    );
  });

  it("returns null when there is nothing to greet", () => {
    expect(deriveFirstName({ name: "" })).toBeNull();
    expect(deriveFirstName({ name: "  \t ", alias: "   " })).toBeNull();
    expect(deriveFirstName({ name: "", alias: null })).toBeNull();
  });

  it("handles Hebrew names and drops bidi overrides that would reorder the line", () => {
    expect(deriveFirstName({ name: "נועה לוי" })).toBe("נועה");
    expect(deriveFirstName({ name: "\u202Bנועה\u202C לוי" })).toBe("נועה");
  });
});

describe("renderForStorage", () => {
  it("fills every field and keeps the listening link as a placeholder", () => {
    const result = renderForStorage(
      {
        subject: "{{artist}} - {{track}} for {{first_name}}",
        body: "Hi {{first_name}},\n{{ listen_link }}\nThanks {{first_name}}!\n{{signature}}",
      },
      data,
    );
    expect(result).toEqual({
      ok: true,
      subject: "Lumen Drift - Night Harbor (Extended Mix) for Noa",
      body: "Hi Noa,\n{{listen_link}}\nThanks Noa!\nLumen Drift\nlumendrift.example.com",
    });
  });

  it("renders track details for label and DJ pitches", () => {
    const body =
      "{{name}} | {{track_title}} | {{track_version}} | {{bpm}} BPM | {{key}} | {{genre}} | {{best_moment}}";
    expect(stored(body).body).toBe(
      "Noa Levi | Night Harbor | Extended Mix | 124 BPM | 8A | Melodic House | 1:35",
    );
  });

  it("formats the best moment as m:ss, or h:mm:ss past an hour", () => {
    const at = (highlightSeconds: number) =>
      renderForStorage(
        { subject: null, body: "{{best_moment}}" },
        { ...data, track: { ...data.track, highlightSeconds } },
      );
    expect(at(0)).toMatchObject({ body: "0:00" });
    expect(at(605)).toMatchObject({ body: "10:05" });
    expect(at(3725)).toMatchObject({ body: "1:02:05" });
  });

  it("names the track without a version when it has none", () => {
    const result = renderForStorage(
      { subject: "{{track}}", body: "" },
      { ...data, track: { title: "Night Harbor", version: null } },
    );
    expect(result).toMatchObject({ ok: true, subject: "Night Harbor" });
  });

  it("fails with every missing value, once each, instead of rendering blanks", () => {
    const result = renderForStorage(
      {
        subject: "{{first_name}}: {{track_version}}",
        body: "{{first_name}} {{signature}} {{bpm}} {{genre}}",
      },
      {
        recipient: { name: "  ", alias: null },
        artist: { displayName: "Lumen Drift", signature: null },
        track: { title: "Night Harbor", version: "   ", genre: "" },
      },
    );
    expect(result).toEqual({
      ok: false,
      error: "missing_values",
      fields: ["first_name", "track_version", "signature", "bpm", "genre"],
    });
  });

  it("only requires the values the template uses", () => {
    const result = renderForStorage(
      { subject: "{{track_title}}", body: "Hi {{first_name}}" },
      { ...data, artist: { displayName: "Lumen Drift", signature: null } },
    );
    expect(result).toMatchObject({ ok: true });
  });

  it("refuses a template with issues and reports them per part", () => {
    const result = renderForStorage(
      { subject: "{{listen_link}}", body: "Hi {{frist_name}}" },
      data,
    );
    expect(result).toEqual({
      ok: false,
      error: "invalid_template",
      subjectIssues: [{ code: "body_only_field", field: "listen_link", start: 0, end: 15 }],
      bodyIssues: [{ code: "unknown_field", field: "frist_name", start: 3, end: 17 }],
    });
  });

  it("refuses values with braces, so no raw placeholder can reach the output", () => {
    const result = renderForStorage(
      { subject: "{{track}}", body: "Hi {{first_name}} {{listen_link}}" },
      {
        ...data,
        recipient: { name: "{{listen_link}}" },
        track: { title: "Night {Harbor" },
      },
    );
    expect(result).toEqual({ ok: false, error: "unsafe_values", fields: ["track", "first_name"] });
  });

  it("refuses a value that carries a listening link", () => {
    const signature = `Lumen Drift\n${listenPageUrl(APP_URL, generateListenToken().token)}`;
    const result = renderForStorage(
      { subject: null, body: "{{signature}}" },
      { ...data, artist: { displayName: "Lumen Drift", signature } },
    );
    expect(result).toEqual({ ok: false, error: "unsafe_values", fields: ["signature"] });
  });

  it("keeps the subject on one line whatever the values contain", () => {
    const result = renderForStorage(
      { subject: "  New promo for {{name}} - {{track_title}}  ", body: "" },
      {
        ...data,
        recipient: { name: "Noa\r\nBcc: someone@example.com" },
        track: { title: "Night\u2028Harbor\u0085Dub\tEdit" },
      },
    );
    expect(result).toMatchObject({
      ok: true,
      subject: "New promo for Noa Bcc: someone@example.com - Night Harbor Dub Edit",
    });
    if (result.ok) expect(result.subject).not.toMatch(/[\r\n\u0085\u2028\u2029]/);
  });

  it("folds line breaks in one-line values in the body too", () => {
    const result = renderForStorage(
      { subject: null, body: "Hi {{first_name}}, {{track_title}} is ready." },
      { ...data, track: { title: "Night\nHarbor" } },
    );
    expect(result).toMatchObject({ body: "Hi Noa, Night Harbor is ready." });
  });

  it("keeps the signature's lines, with LF line endings and no control characters", () => {
    const result = renderForStorage(
      { subject: null, body: "Thanks!\r\n{{signature}}" },
      {
        ...data,
        artist: {
          displayName: "Lumen Drift",
          signature: "\n-- \r\nLumen\u0000 Drift\r\nTel Aviv\n",
        },
      },
    );
    expect(result).toMatchObject({ body: "Thanks!\n-- \nLumen Drift\nTel Aviv" });
  });

  it("returns a null subject for channels without one", () => {
    expect(stored("Hi {{first_name}}").subject).toBeNull();
  });

  it("renders Hebrew names and text", () => {
    const result = renderForStorage(
      {
        subject: "{{track_title}} - שלום {{first_name}}",
        body: "היי {{first_name}}, {{listen_link}}",
      },
      withRecipient({ name: "נועה לוי" }),
    );
    expect(result).toEqual({
      ok: true,
      subject: "Night Harbor - שלום נועה",
      body: "היי נועה, {{listen_link}}",
    });
  });

  it("produces a body that preview and delivery accept", () => {
    const { body } = stored("{{first_name}} {{listen_link}} {{signature}}");
    expect(renderPreview(body, APP_URL).ok).toBe(true);
    expect(renderForDelivery(body, listenPageUrl(APP_URL, generateListenToken().token)).ok).toBe(
      true,
    );
  });
});

describe("renderPreview", () => {
  it("masks every listening link", () => {
    const { body } = stored("Hi {{first_name}}: {{listen_link}}\nAgain: {{listen_link}}");
    expect(renderPreview(body, APP_URL)).toEqual({
      ok: true,
      body: `Hi Noa: ${APP_URL}/l/${LISTEN_LINK_MASK}\nAgain: ${APP_URL}/l/${LISTEN_LINK_MASK}`,
    });
  });

  it("accepts APP_URL with a trailing slash", () => {
    expect(renderPreview(LISTEN_LINK_PLACEHOLDER, `${APP_URL}/`)).toEqual({
      ok: true,
      body: `${APP_URL}/l/••••••••`,
    });
  });

  it("refuses text that still has other fields to fill", () => {
    expect(renderPreview("Hi {{first_name}} {{listen_link}}", APP_URL)).toEqual({
      ok: false,
      error: "invalid_stored_body",
    });
  });

  it("refuses a body that already holds a real link", () => {
    const delivered = `Listen: ${listenPageUrl(APP_URL, generateListenToken().token)}`;
    expect(renderPreview(delivered, APP_URL)).toEqual({ ok: false, error: "invalid_stored_body" });
  });
});

describe("renderForDelivery", () => {
  it("puts the real link in every placeholder", () => {
    const { token } = generateListenToken();
    const url = listenPageUrl(APP_URL, token);
    const { body } = stored("Hi {{first_name}}: {{listen_link}}\nAgain: {{listen_link}}");
    expect(renderForDelivery(body, url)).toEqual({
      ok: true,
      body: `Hi Noa: ${url}\nAgain: ${url}`,
    });
  });

  it("accepts an APP_URL with a base path", () => {
    const url = listenPageUrl("https://example.com/promo/", generateListenToken().token);
    expect(renderForDelivery(LISTEN_LINK_PLACEHOLDER, url)).toEqual({ ok: true, body: url });
  });

  it("refuses anything that is not a listening URL", () => {
    const { token } = generateListenToken();
    const invalid = [
      listenPageUrl(APP_URL, LISTEN_LINK_MASK),
      `${APP_URL}/l/${token}\r\nBcc: someone@example.com`,
      `${APP_URL}/l/${token} `,
      `javascript:alert(1)//l/${token}`,
      `${APP_URL}/l/${token.slice(1)}`,
      `${APP_URL}/x/${token}`,
      `${APP_URL}/?next=/l/${token}`,
      "",
    ];
    for (const url of invalid) {
      expect(renderForDelivery(LISTEN_LINK_PLACEHOLDER, url)).toEqual({
        ok: false,
        error: "invalid_listen_url",
      });
    }
  });

  it("refuses a template that was never rendered for storage", () => {
    const url = listenPageUrl(APP_URL, generateListenToken().token);
    expect(renderForDelivery("Hi {{first_name}}, {{listen_link}}", url)).toEqual({
      ok: false,
      error: "invalid_stored_body",
    });
    expect(renderForDelivery("Hi {{first_name", url)).toEqual({
      ok: false,
      error: "invalid_stored_body",
    });
  });

  it("refuses to deliver a body twice", () => {
    const url = listenPageUrl(APP_URL, generateListenToken().token);
    const first = renderForDelivery(LISTEN_LINK_PLACEHOLDER, url);
    if (!first.ok) throw new Error("expected a delivered body");
    expect(renderForDelivery(first.body, url)).toEqual({ ok: false, error: "invalid_stored_body" });
  });

  it("returns a type that cannot be passed where a stored body is expected", () => {
    const saveToMessage = (body: StoredBody): StoredBody => body;
    const { body } = stored("{{listen_link}}");
    const delivered = renderForDelivery(body, listenPageUrl(APP_URL, generateListenToken().token));
    if (!delivered.ok) throw new Error("expected a delivered body");
    const live: DeliverableBody = delivered.body;

    expect(saveToMessage(body)).toBe(LISTEN_LINK_PLACEHOLDER);
    // @ts-expect-error a body with a live token is not a StoredBody
    expect(() => saveToMessage(live)).not.toThrow();
    // @ts-expect-error plain text has not been through renderForStorage
    expect(() => saveToMessage("Hi there")).not.toThrow();
  });
});

describe("listenPageUrl", () => {
  it("joins APP_URL and the token with exactly one slash", () => {
    expect(listenPageUrl("https://promo.example.com", "abc")).toBe(
      "https://promo.example.com/l/abc",
    );
    expect(listenPageUrl("https://promo.example.com//", "abc")).toBe(
      "https://promo.example.com/l/abc",
    );
  });
});

describe("the nickname field", () => {
  const template = { subject: null, body: "Hey {{nickname}}! {{listen_link}}" };
  const base = {
    artist: { displayName: "Nova Lights" },
    track: { title: "Night Drive" },
  };

  it("uses the saved nickname", () => {
    const rendered = renderForStorage(template, {
      ...base,
      recipient: { name: "Mara Example", alias: "DJ Mara" },
    });
    expect(rendered.ok && rendered.body).toBe("Hey DJ Mara! {{listen_link}}");
  });

  it("falls back to the first name", () => {
    const rendered = renderForStorage(template, { ...base, recipient: { name: "Mara Example" } });
    expect(rendered.ok && rendered.body).toBe("Hey Mara! {{listen_link}}");
  });
});

describe("templateSegments", () => {
  const join = (text: string) =>
    templateSegments(text)
      .map((segment) => (typeof segment === "string" ? segment : segment.raw))
      .join("");

  it("splits text into literal parts and known fields", () => {
    expect(templateSegments("Hey {{first_name}},\n{{ listen_link }}")).toEqual([
      "Hey ",
      { field: "first_name", raw: "{{first_name}}" },
      ",\n",
      { field: "listen_link", raw: "{{ listen_link }}" },
    ]);
  });

  it("leaves unknown fields and stray braces as text", () => {
    expect(templateSegments("{{nope}} {first_name} }} {{")).toEqual([
      "{{nope}} {first_name} }} {{",
    ]);
    expect(templateSegments("")).toEqual([]);
  });

  it.each([
    "",
    "No fields at all",
    "{{first_name}}{{track}}{{listen_link}}",
    "Hi {{ first_name }},\n\n\n{{track}}\n{{listen_link}}\n",
    "{{nope}} and {{first_name}} and {{}}",
    "{ {{first_name}} } }} {{ {{{track}}} {a: 1}",
    "{{first_name",
  ])("puts %j back together unchanged", (text) => {
    expect(join(text)).toBe(text);
  });
});

it("isBodyOnlyField names the fields a subject cannot hold", () => {
  expect(MERGE_FIELDS.filter(isBodyOnlyField)).toEqual([
    "signature",
    "listen_link",
    "soundcloud_link",
    "catalog_link",
  ]);
});

describe("{{catalog_link}}", () => {
  const catalogToken = generateListenToken().token;
  const catalogUrl = catalogPageUrl(APP_URL, catalogToken);
  const line = "More of my music:";

  it("is a known field that only goes in the message", () => {
    expect(MERGE_FIELDS).toContain("catalog_link");
    expect(isBodyOnlyField("catalog_link")).toBe(true);
    expect(parseTemplate("Hi {{catalog_link}}", "subject").issues).toMatchObject([
      { code: "body_only_field", field: "catalog_link" },
    ]);
  });

  it("stays a placeholder in the stored text", () => {
    expect(stored("More: {{catalog_link}}").body).toBe(`More: ${CATALOG_LINK_PLACEHOLDER}`);
  });

  it("flags a pasted catalog address", () => {
    expect(parseTemplate(`Here: ${catalogUrl}`, "body").issues).toMatchObject([
      { code: "listen_url_in_text" },
    ]);
  });

  it("adds the artist's line under the listening link of a first message", () => {
    expect(withCatalog("Hi\n{{listen_link}}\nBye", { line }, "initial")).toBe(
      `Hi\n{{listen_link}}\n${line} {{catalog_link}}\nBye`,
    );
  });

  it("adds the line at the end when there is no listening link", () => {
    expect(withCatalog("Hi there", { line }, "initial")).toBe(`Hi there\n${line} {{catalog_link}}`);
  });

  it("adds no line to a follow-up, or where the artist placed the link", () => {
    expect(withCatalog("Hi {{listen_link}}", { line }, "follow_up")).toBe("Hi {{listen_link}}");
    const placed = "Hi {{listen_link}}\nAll of it: {{catalog_link}}";
    expect(withCatalog(placed, { line }, "initial")).toBe(placed);
  });

  it("leaves out every line with the link when the catalog is not on for the person", () => {
    expect(withCatalog("Hi {{listen_link}}\nAll: {{catalog_link}}\nBye", null, "follow_up")).toBe(
      "Hi {{listen_link}}\nBye",
    );
  });

  it("keeps the listening link that shares a line with the catalog link", () => {
    expect(withCatalog("Listen: {{listen_link}} · more: {{catalog_link}}", null, "initial")).toBe(
      "Listen: {{listen_link}}",
    );
    expect(
      withCatalog("More: {{catalog_link}} and the track: {{listen_link}}", null, "initial"),
    ).toBe("and the track: {{listen_link}}");
    expect(withCatalog("{{soundcloud_link}} or {{catalog_link}}!", null, "initial")).toBe(
      "{{soundcloud_link}}!",
    );
  });

  it("masks the catalog link in the preview", () => {
    expect(renderPreview(stored("Hi {{listen_link}}").body, APP_URL, { line })).toEqual({
      ok: true,
      body: `Hi ${APP_URL}/l/${LISTEN_LINK_MASK}\n${line} ${APP_URL}/c/${LISTEN_LINK_MASK}`,
    });
  });

  it("puts the person's catalog address in the delivered text", () => {
    const listenUrl = listenPageUrl(APP_URL, generateListenToken().token);
    expect(
      renderForDelivery(stored("Hi {{listen_link}}").body, listenUrl, { line, url: catalogUrl }),
    ).toEqual({ ok: true, body: `Hi ${listenUrl}\n${line} ${catalogUrl}` });
  });

  it("refuses a catalog address that is not one", () => {
    const listenUrl = listenPageUrl(APP_URL, generateListenToken().token);
    expect(
      renderForDelivery("{{listen_link}} {{catalog_link}}", listenUrl, {
        line,
        url: `${APP_URL}/x/${catalogToken}`,
      }),
    ).toEqual({ ok: false, error: "invalid_listen_url" });
  });

  it("drops a hand-placed link when no catalog goes to the person", () => {
    const listenUrl = listenPageUrl(APP_URL, generateListenToken().token);
    expect(
      renderForDelivery("{{listen_link}}\nMore: {{catalog_link}}", listenUrl, null, "follow_up"),
    ).toEqual({ ok: true, body: listenUrl });
  });
});
