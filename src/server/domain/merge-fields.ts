/**
 * Merge fields for campaign messages: a one-line subject and a plain-text body
 * with `{{field}}` placeholders.
 *
 * Listening tokens exist only in delivered messages (ADR-0003 §5), so
 * rendering has two stages. `renderForStorage` fills every field except the
 * two links, which stay as the `{{listen_link}}` and `{{soundcloud_link}}`
 * placeholders in the text saved on `message`. From that saved text,
 * `renderPreview` shows the artist masked links and `renderForDelivery` puts
 * the real ones in, inside the send job or the assisted queue's "Copy
 * message". Both links carry the same token: `{{soundcloud_link}}` is the
 * listening link's `/soundcloud` page, which records the press and then
 * opens the track on SoundCloud.
 *
 * This module imports nothing, so the composer can also run `parseTemplate`
 * in the browser.
 */

export const MERGE_FIELDS = [
  "first_name",
  "nickname",
  "name",
  "artist",
  "track",
  "track_title",
  "track_version",
  "bpm",
  "key",
  "genre",
  "best_moment",
  "signature",
  "listen_link",
  "soundcloud_link",
  "catalog_link",
] as const;

export type MergeField = (typeof MERGE_FIELDS)[number];
/** Fields that become the recipient's own links, filled at delivery. */
export type LinkField = "listen_link" | "soundcloud_link" | "catalog_link";
/** Fields filled when the message is saved. The links are filled at delivery. */
export type ValueField = Exclude<MergeField, LinkField>;

const LINK_FIELDS: ReadonlySet<MergeField> = new Set<MergeField>([
  "listen_link",
  "soundcloud_link",
  "catalog_link",
]);

export const LISTEN_LINK_PLACEHOLDER = "{{listen_link}}";
export const SOUNDCLOUD_LINK_PLACEHOLDER = "{{soundcloud_link}}";
/** The person's own catalog page (Pro and Max), filled at delivery like the listening link. */
export const CATALOG_LINK_PLACEHOLDER = "{{catalog_link}}";
/** Appended to the listening URL: the page that records the press, then opens SoundCloud. */
export const SOUNDCLOUD_LINK_PATH = "/soundcloud";
/** Stands in for the token wherever the artist sees a message before it is sent. */
export const LISTEN_LINK_MASK = "••••••••";

// The subject is a header line. A signature has several lines, and a link
// there would show the token in every notification and inbox list.
const BODY_ONLY_FIELDS: ReadonlySet<MergeField> = new Set<MergeField>([
  "signature",
  ...LINK_FIELDS,
]);
const KNOWN_FIELDS: ReadonlySet<string> = new Set(MERGE_FIELDS);

// A release has a title; these belong to one track of it.
const TRACK_ONLY_FIELDS: ReadonlySet<MergeField> = new Set<MergeField>([
  "track_version",
  "bpm",
  "key",
  "genre",
  "best_moment",
  "soundcloud_link",
]);

// The 22-character base64url listening token (128 bits, server/crypto/tokens).
// Repeated here to keep this module import-free; a test keeps them in sync.
const TOKEN = "[A-Za-z0-9_-]{22}";
// A listening or catalog path holding a real token or the preview mask.
const LISTEN_PATH = new RegExp(`/[lc]/(?:${TOKEN}(?![A-Za-z0-9_-])|•+)`, "g");
const LISTEN_URL = new RegExp(`^https?://[^\\s/?#]+(?:/[^\\s?#]*)?/l/${TOKEN}$`);
const CATALOG_URL = new RegExp(`^https?://[^\\s/?#]+(?:/[^\\s?#]*)?/c/${TOKEN}$`);
const SINGLE_BRACES = /(?<!\{)\{\s*([a-z_]+)\s*\}(?!\})/g;
const LINE_BREAK = /\r\n?|[\n\v\f\u0085\u2028\u2029]/g;
// An unterminated embedding, override or isolate in a value would reorder the
// rest of the line after it. LRM/RLM marks have no scope and are kept.
const SCOPED_BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g;
const CONTROL_CHARS = /\p{Cc}/gu;
const CONTROL_CHARS_EXCEPT_LF_TAB = /[^\P{Cc}\n\t]/gu;

export type TemplatePart = "subject" | "body";

/**
 * A problem in a template, for the composer to show before approval.
 * Offsets are UTF-16 code units (JavaScript string indexes, as in a
 * textarea's `selectionStart`); `end` is exclusive.
 */
export type TemplateIssue = { start: number; end: number } & (
  | { code: "unknown_field"; field: string }
  | { code: "single_braces" | "body_only_field"; field: MergeField }
  /** A field about one track, in a campaign that sends a release (which has none). */
  | { code: "track_field_in_release"; field: MergeField }
  | {
      code:
        | "empty_field"
        | "unclosed_braces"
        | "stray_closing_braces"
        | "line_break_in_subject"
        | "listen_url_in_text"
        | "soundcloud_link_unavailable";
    }
);

export interface TemplateOptions {
  /**
   * Whether the campaign's track has a SoundCloud link. False makes
   * `{{soundcloud_link}}` an issue; leave it out where the track is not known
   * yet (a preset), and the field is accepted.
   */
  soundcloudLink?: boolean;
  /**
   * The campaign sends a release. Its fields about one track (BPM, key, best
   * moment, SoundCloud link...) can never have a value, so each is an issue
   * where it is written, rather than a value to fill in.
   */
  release?: boolean;
}

export interface TemplateCheck {
  /** Each field once, in order of first use. */
  fields: MergeField[];
  issues: TemplateIssue[];
}

/** Literal text, or a known field with the exact text it was written as. */
export type TemplateSegment = string | { field: MergeField; raw: string };

interface Scan extends TemplateCheck {
  segments: TemplateSegment[];
}

function isMergeField(name: string): name is MergeField {
  return KNOWN_FIELDS.has(name);
}

function scan(text: string, part: TemplatePart, options: TemplateOptions = {}): Scan {
  const segments: TemplateSegment[] = [];
  const fields: MergeField[] = [];
  const issues: TemplateIssue[] = [];
  let literalStart = 0;
  let cursor = 0;

  while (cursor < text.length) {
    const open = text.indexOf("{{", cursor);
    const close = text.indexOf("}}", cursor);
    if (close !== -1 && (open === -1 || close < open)) {
      issues.push({ code: "stray_closing_braces", start: close, end: close + 2 });
      cursor = close + 2;
      continue;
    }
    if (open === -1) break;

    const end = text.indexOf("}}", open + 2);
    const nextOpen = text.indexOf("{{", open + 2);
    if (end === -1 || (nextOpen !== -1 && nextOpen < end)) {
      issues.push({ code: "unclosed_braces", start: open, end: open + 2 });
      cursor = open + 2;
      continue;
    }

    const name = text.slice(open + 2, end).trim();
    const span = { start: open, end: end + 2 };
    if (name === "") {
      issues.push({ code: "empty_field", ...span });
    } else if (!isMergeField(name)) {
      issues.push({ code: "unknown_field", field: name, ...span });
    } else {
      if (part === "subject" && BODY_ONLY_FIELDS.has(name)) {
        issues.push({ code: "body_only_field", field: name, ...span });
      } else if (options.release === true && TRACK_ONLY_FIELDS.has(name)) {
        issues.push({ code: "track_field_in_release", field: name, ...span });
      } else if (name === "soundcloud_link" && options.soundcloudLink === false) {
        issues.push({ code: "soundcloud_link_unavailable", ...span });
      }
      if (!fields.includes(name)) fields.push(name);
      segments.push(text.slice(literalStart, open), {
        field: name,
        raw: text.slice(open, span.end),
      });
      literalStart = span.end;
    }
    cursor = span.end;
  }
  segments.push(text.slice(literalStart));

  for (const match of text.matchAll(SINGLE_BRACES)) {
    const name = match[1] ?? "";
    if (isMergeField(name)) {
      issues.push({
        code: "single_braces",
        field: name,
        start: match.index,
        end: match.index + match[0].length,
      });
    }
  }
  if (part === "subject") {
    for (const match of text.matchAll(LINE_BREAK)) {
      issues.push({
        code: "line_break_in_subject",
        start: match.index,
        end: match.index + match[0].length,
      });
    }
  }
  // A pasted link would send one person's page to everyone, and a token must
  // never sit in stored text.
  for (const match of text.matchAll(LISTEN_PATH)) {
    issues.push({
      code: "listen_url_in_text",
      start: match.index,
      end: match.index + match[0].length,
    });
  }

  issues.sort((a, b) => a.start - b.start);
  return { segments, fields, issues };
}

function fill(
  segments: readonly TemplateSegment[],
  valueOf: (field: MergeField) => string,
): string {
  return segments.map((s) => (typeof s === "string" ? s : valueOf(s.field))).join("");
}

/** Fields used and problems found, for the composer to warn before approval. */
export function parseTemplate(
  text: string,
  part: TemplatePart,
  options: TemplateOptions = {},
): TemplateCheck {
  const { fields, issues } = scan(text, part, options);
  return { fields, issues };
}

/**
 * The text as the message editor shows it: literal parts and known fields.
 * Anything else in braces stays literal, so joining the parts (`raw` for a
 * field) always gives the same text back.
 */
export function templateSegments(text: string): TemplateSegment[] {
  return scan(text, "body").segments.filter((segment) => segment !== "");
}

/** Whether a field is one of the recipient's own links. */
export function isLinkField(field: MergeField): field is LinkField {
  return LINK_FIELDS.has(field);
}

/** Whether a field has no value when the campaign sends a release. */
export function isTrackOnlyField(field: MergeField): boolean {
  return TRACK_ONLY_FIELDS.has(field);
}

/** Whether a field can only go in the message, not in the subject. */
export function isBodyOnlyField(field: MergeField): boolean {
  return BODY_ONLY_FIELDS.has(field);
}

// A SoundCloud or Dropbox address with a path, typed or pasted into the text.
const UNTRACKED_LINK =
  /(?<![\w.@/-])(?:https?:\/\/)?(?:[a-z0-9-]+\.)*(?:soundcloud\.com|dropbox\.com)\/[^\s<>"')\]]+/gi;

/**
 * SoundCloud and Dropbox links typed into the text by hand. LinkTrack cannot
 * see what happens behind them, so the composer warns (without blocking) and
 * points to `{{soundcloud_link}}`. The text is never changed.
 */
export function findUntrackedLinks(text: string): { start: number; end: number }[] {
  return [...text.matchAll(UNTRACKED_LINK)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }));
}

/** One line, with no control characters, so no CR/LF can start a new header line. */
function inlineValue(value: string | null | undefined): string | null {
  if (!value) return null;
  const clean = value
    .normalize("NFC")
    .replace(SCOPED_BIDI_CONTROLS, "")
    .replace(CONTROL_CHARS, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean === "" ? null : clean;
}

function multilineValue(value: string | null | undefined): string | null {
  if (!value) return null;
  const clean = value
    .normalize("NFC")
    .replace(SCOPED_BIDI_CONTROLS, "")
    .replace(LINE_BREAK, "\n")
    .replace(CONTROL_CHARS_EXCEPT_LF_TAB, "")
    .trim();
  return clean === "" ? null : clean;
}

/**
 * The name to greet a contact by: the first word of their name. With no name,
 * or when the name is only their alias (someone known by a DJ name), the whole
 * alias is used, because "Velvet Static" is one name and "Velvet" is not.
 * Family-name-first names come out wrong; every message is previewed before
 * approval, and the artist can write that one by hand.
 */
export function deriveFirstName(contact: { name: string; alias?: string | null }): string | null {
  const name = inlineValue(contact.name);
  const alias = inlineValue(contact.alias);
  if (alias !== null && (name === null || name.toLowerCase() === alias.toLowerCase())) {
    return alias;
  }
  if (name === null) return null;
  const space = name.indexOf(" ");
  return space === -1 ? name : name.slice(0, space);
}

/** The data a message is rendered from. The shapes match the database rows. */
export interface MergeData {
  recipient: { name: string; alias?: string | null };
  artist: { displayName: string; signature?: string | null };
  track: {
    title: string;
    /**
     * The title is a release's (an EP or album). It has no version, BPM, key
     * or best moment of its own, so those fields stay without a value.
     */
    isRelease?: boolean;
    version?: string | null;
    bpm?: number | null;
    musicalKey?: string | null;
    genre?: string | null;
    highlightSeconds?: number | null;
    /** See `TemplateOptions.soundcloudLink`; unknown when left out. */
    hasSoundCloudLink?: boolean;
  };
}

function trackName(track: MergeData["track"]): string | null {
  const title = inlineValue(track.title);
  const version = inlineValue(track.version);
  return title !== null && version !== null ? `${title} (${version})` : title;
}

function bpmValue(bpm: number | null | undefined): string | null {
  return typeof bpm === "number" && Number.isFinite(bpm) && bpm > 0 ? String(bpm) : null;
}

/** "m:ss", or "h:mm:ss" past an hour: the way DJs write cue points. */
function timestamp(seconds: number | null | undefined): string | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return null;
  const total = Math.floor(seconds);
  const s = String(total % 60).padStart(2, "0");
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

const RESOLVERS: Record<ValueField, (data: MergeData) => string | null> = {
  first_name: (d) => deriveFirstName(d.recipient),
  // What the artist calls them; the first name when no nickname is saved.
  nickname: (d) => inlineValue(d.recipient.alias) ?? deriveFirstName(d.recipient),
  name: (d) => inlineValue(d.recipient.name),
  artist: (d) => inlineValue(d.artist.displayName),
  track: (d) => trackName(d.track),
  track_title: (d) => inlineValue(d.track.title),
  track_version: (d) => inlineValue(d.track.version),
  bpm: (d) => bpmValue(d.track.bpm),
  key: (d) => inlineValue(d.track.musicalKey),
  genre: (d) => inlineValue(d.track.genre),
  best_moment: (d) => timestamp(d.track.highlightSeconds),
  signature: (d) => multilineValue(d.artist.signature),
};

// A brace could join the template's text into a new placeholder, and a
// listening link would reach the wrong person or put a token in storage.
function isSafeValue(value: string): boolean {
  return !/[{}]/.test(value) && value.search(LISTEN_PATH) === -1;
}

declare const storedBody: unique symbol;
/**
 * A body as saved on `message.body`: every field filled except the listening
 * link, which is still the placeholder. Only `renderForStorage` makes one, so
 * code that saves only this type cannot be handed a body with a live token.
 */
export type StoredBody = string & { readonly [storedBody]: true };

declare const deliverableBody: unique symbol;
/** Holds a live listening token: hand it to the channel, then drop it. Never save or log it. */
export type DeliverableBody = string & { readonly [deliverableBody]: true };

export interface MessageTemplate {
  /** Null on channels without a subject (SoundCloud, Trackstack, Instagram, WhatsApp). */
  subject: string | null;
  body: string;
}

export type StorageRenderResult =
  | { ok: true; subject: string | null; body: StoredBody }
  | {
      ok: false;
      error: "invalid_template";
      subjectIssues: TemplateIssue[];
      bodyIssues: TemplateIssue[];
    }
  | { ok: false; error: "missing_values" | "unsafe_values"; fields: ValueField[] };

/**
 * Renders the shared template, or one recipient's own text, into what is saved
 * on the message. Every field the text uses must have a value: an empty one
 * fails with `missing_values` rather than leaving a blank in the message.
 */
export function renderForStorage(template: MessageTemplate, data: MergeData): StorageRenderResult {
  const options: TemplateOptions = {
    ...(data.track.hasSoundCloudLink === undefined
      ? {}
      : { soundcloudLink: data.track.hasSoundCloudLink }),
    ...(data.track.isRelease === true ? { release: true } : {}),
  };
  const subject = template.subject === null ? null : scan(template.subject, "subject", options);
  const body = scan(template.body, "body", options);
  const subjectIssues = subject?.issues ?? [];
  if (subjectIssues.length > 0 || body.issues.length > 0) {
    return { ok: false, error: "invalid_template", subjectIssues, bodyIssues: body.issues };
  }

  const missing = new Set<ValueField>();
  const unsafe = new Set<ValueField>();
  const valueOf = (field: MergeField): string => {
    if (field === "listen_link") return LISTEN_LINK_PLACEHOLDER;
    if (field === "soundcloud_link") return SOUNDCLOUD_LINK_PLACEHOLDER;
    if (field === "catalog_link") return CATALOG_LINK_PLACEHOLDER;
    const value = RESOLVERS[field](data);
    if (value === null) missing.add(field);
    else if (!isSafeValue(value)) unsafe.add(field);
    return value ?? "";
  };
  const subjectText = subject === null ? null : fill(subject.segments, valueOf).trim();
  // Browsers submit textarea text with CRLF; stored bodies use one line ending.
  const bodyText = fill(body.segments, valueOf).replace(/\r\n?/g, "\n");

  if (missing.size > 0) return { ok: false, error: "missing_values", fields: [...missing] };
  if (unsafe.size > 0) return { ok: false, error: "unsafe_values", fields: [...unsafe] };
  return { ok: true, subject: subjectText, body: bodyText as StoredBody };
}

/** Segments of a stored body, or null if it is not one (unfilled fields, a live link). */
function storedSegments(body: string): TemplateSegment[] | null {
  const { segments, fields, issues } = scan(body, "body");
  const onlyLinks = fields.every((field) => LINK_FIELDS.has(field));
  return issues.length === 0 && onlyLinks ? segments : null;
}

/** The recipient's listening page. `appUrl` is APP_URL, with or without a trailing slash. */
export function listenPageUrl(appUrl: string, token: string): string {
  return `${appUrl.replace(/\/+$/, "")}/l/${token}`;
}

/** The link `{{soundcloud_link}}` becomes: the listening page's SoundCloud hand-off. */
export function soundCloudLinkUrl(listenUrl: string): string {
  return `${listenUrl}${SOUNDCLOUD_LINK_PATH}`;
}

/** The person's catalog page. `appUrl` is APP_URL, with or without a trailing slash. */
export function catalogPageUrl(appUrl: string, token: string): string {
  return `${appUrl.replace(/\/+$/, "")}/c/${token}`;
}

/** Fills the link fields: both listening ones from one URL, so they share the token. */
function linkValue(listenUrl: string, catalogUrl: string) {
  return (field: MergeField): string => {
    if (field === "soundcloud_link") return soundCloudLinkUrl(listenUrl);
    if (field === "catalog_link") return catalogUrl;
    return listenUrl;
  };
}

export type MessageKind = "initial" | "follow_up";

/** The artist's line before the catalog link, when the catalog goes to this person. */
export type CatalogInMessage = { line: string } | null;

const OTHER_LINK_PLACEHOLDERS = [LISTEN_LINK_PLACEHOLDER, SOUNDCLOUD_LINK_PLACEHOLDER];

/**
 * A line without its catalog link. Alone, the line goes; next to a listening
 * link, only the catalog link and the words leading to it go, because the
 * listening link must always reach the person.
 */
function withoutCatalogLink(line: string): string | null {
  if (!OTHER_LINK_PLACEHOLDERS.some((placeholder) => line.includes(placeholder))) return null;
  let rest = line;
  for (let at = rest.indexOf(CATALOG_LINK_PLACEHOLDER); at !== -1;) {
    const from = Math.max(
      0,
      ...OTHER_LINK_PLACEHOLDERS.map((placeholder) => {
        const found = rest.lastIndexOf(placeholder, at);
        return found === -1 ? 0 : found + placeholder.length;
      }),
    );
    rest = rest.slice(0, from) + rest.slice(at + CATALOG_LINK_PLACEHOLDER.length);
    at = rest.indexOf(CATALOG_LINK_PLACEHOLDER);
  }
  return rest.trim();
}

/**
 * Where the catalog link goes in one person's message. When the catalog is on
 * for them and a first message has no `{{catalog_link}}`, the artist's line
 * with the link goes under the listening link (or last, without one).
 * Follow-ups only carry it where the artist put it. When the catalog is not
 * on for them, the link is left out, so nobody gets a closed page.
 */
export function withCatalog(storedBody: string, catalog: CatalogInMessage, kind: MessageKind) {
  const lines = storedBody.split("\n");
  if (catalog === null) {
    return lines
      .flatMap((line) => {
        if (!line.includes(CATALOG_LINK_PLACEHOLDER)) return [line];
        const kept = withoutCatalogLink(line);
        return kept === null ? [] : [kept];
      })
      .join("\n");
  }
  if (kind !== "initial" || storedBody.includes(CATALOG_LINK_PLACEHOLDER)) return storedBody;
  const added = `${inlineValue(catalog.line) ?? ""} ${CATALOG_LINK_PLACEHOLDER}`.trim();
  const listenLine = lines.findIndex((line) => line.includes(LISTEN_LINK_PLACEHOLDER));
  lines.splice(listenLine === -1 ? lines.length : listenLine + 1, 0, added);
  return lines.join("\n");
}

export type PreviewResult =
  { ok: true; body: string } | { ok: false; error: "invalid_stored_body" };

/** The message as the artist approves it: exact, except that the tokens are masked. */
export function renderPreview(
  storedBody: string,
  appUrl: string,
  catalog: CatalogInMessage = null,
  kind: MessageKind = "initial",
): PreviewResult {
  const segments = storedSegments(withCatalog(storedBody, catalog, kind));
  if (segments === null) return { ok: false, error: "invalid_stored_body" };
  const masked = linkValue(
    listenPageUrl(appUrl, LISTEN_LINK_MASK),
    catalogPageUrl(appUrl, LISTEN_LINK_MASK),
  );
  return { ok: true, body: fill(segments, masked) };
}

export type DeliveryResult =
  | { ok: true; body: DeliverableBody }
  | { ok: false; error: "invalid_stored_body" | "invalid_listen_url" };

/**
 * Puts the freshly issued listening URL into a stored body, at the moment of
 * delivery; `{{soundcloud_link}}` gets the same URL's `/soundcloud` page, and
 * `{{catalog_link}}` the person's catalog address (see `withCatalog`).
 */
export function renderForDelivery(
  storedBody: string,
  listenUrl: string,
  catalog: { line: string; url: string } | null = null,
  kind: MessageKind = "initial",
): DeliveryResult {
  if (!LISTEN_URL.test(listenUrl) || !URL.canParse(listenUrl)) {
    return { ok: false, error: "invalid_listen_url" };
  }
  if (catalog !== null && (!CATALOG_URL.test(catalog.url) || !URL.canParse(catalog.url))) {
    return { ok: false, error: "invalid_listen_url" };
  }
  const segments = storedSegments(withCatalog(storedBody, catalog, kind));
  if (segments === null) return { ok: false, error: "invalid_stored_body" };
  return {
    ok: true,
    body: fill(segments, linkValue(listenUrl, catalog?.url ?? "")) as DeliverableBody,
  };
}
