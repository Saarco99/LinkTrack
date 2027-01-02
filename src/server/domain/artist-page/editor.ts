import { z } from "zod";
import { withHttps } from "../artist-profile";
import { calendarDaySchema } from "../calendar-day";
import { isHexColor } from "../color";
import { isPrivateLink, linkProblemIn } from "../private-links";
import { PAGE_LOOKS } from "./looks";
import {
  comingShows,
  isShownOn,
  partLimits,
  publicUrlSchema,
  type HeardTrack,
  type PagePart,
  type PartKind,
  type PartTrack,
} from "./parts";

/*
 * An artist page while it is edited. A draft has what stands in the fields,
 * all of it text; `pageInputSchema` makes of it what is stored, in the
 * browser to show what is wrong and on the server to decide.
 */

/** Words for everybody to read. Looking for a link in very long ones would take minutes. */
const atMost = (max: number) =>
  z
    .string()
    .max(max, { error: "tooLong", abort: true })
    .superRefine((text, ctx) => {
      const problem = linkProblemIn(text);
      if (!problem) return;
      // A link field is opened at the save. Here the artist has to paste the full one.
      const message = problem === "shortLink" ? "shortLinkInWords" : problem;
      ctx.addIssue({ code: "custom", message });
    });
const line = (max: number) =>
  z
    .string()
    .transform((typed) => typed.replace(/[\p{Cc}\s]+/gu, " ").trim())
    .pipe(atMost(max));
const words = (max: number) =>
  z
    .string()
    .transform((typed) =>
      typed
        .replace(/\r\n?/g, "\n")
        .replace(/[^\P{Cc}\n]/gu, "")
        .trim(),
    )
    .pipe(atMost(max));
const filled = z.string().min(1, { error: "required" });
const emptyIsNull = (text: string): string | null => text || null;
const address = (typed: string): string => withHttps(typed.trim());
const url = z.string().transform(address).pipe(filled).pipe(publicUrlSchema);
const nothing = z.literal("").transform(() => null);
/** What is wrong with it is the first thing that is wrong with the address. */
const urlIfAny = z.string().transform((typed, ctx) => {
  if (typed.trim() === "") return null;
  const read = url.safeParse(typed);
  if (read.success) return read.data;
  ctx.addIssue({ code: "custom", message: read.error.issues[0]?.message ?? "invalidUrl" });
  return z.NEVER;
});

const isDay = (text: string) => calendarDaySchema.safeParse(text).success;
const day = z.string().refine(isDay, { error: "invalidDate" });

const show = z.object({
  date: filled.pipe(day),
  place: line(partLimits.place).pipe(filled),
  city: line(partLimits.place).transform(emptyIsNull),
  url: urlIfAny,
});

const dayIfAny = z.union([nothing, day], { error: "invalidDate" });
const everyPart = {
  id: z.uuid(),
  isOn: z.boolean(),
  showFrom: dayIfAny,
  hideAfter: dayIfAny,
};

export const partInputSchema = z
  .discriminatedUnion("kind", [
    z.object({
      ...everyPart,
      kind: z.literal("link"),
      title: line(partLimits.title).pipe(filled),
      note: line(partLimits.note).transform(emptyIsNull),
      url,
      standsOut: z.boolean(),
      /** What happens to its picture at this save. */
      picture: z.enum(["keep", "remove", "new"]),
    }),
    z.object({
      ...everyPart,
      kind: z.literal("release"),
      trackId: filled.pipe(z.uuid({ error: "invalidChoice" })),
      note: line(partLimits.note).transform(emptyIsNull),
    }),
    z.object({
      ...everyPart,
      kind: z.literal("shows"),
      title: line(partLimits.title).pipe(filled),
      shows: z.array(show).max(partLimits.shows),
    }),
    z.object({
      ...everyPart,
      kind: z.literal("text"),
      title: line(partLimits.title).transform(emptyIsNull),
      note: words(partLimits.text).pipe(filled),
    }),
    z.object({
      ...everyPart,
      kind: z.literal("booking"),
      title: line(partLimits.title).pipe(filled),
      email: line(partLimits.email)
        .pipe(filled)
        .pipe(z.email({ error: "invalidEmail" })),
    }),
    z.object({
      ...everyPart,
      kind: z.literal("listen"),
      title: line(partLimits.title).pipe(filled),
    }),
  ])
  .refine((part) => !part.showFrom || !part.hideAfter || part.showFrom <= part.hideAfter, {
    path: ["hideAfter"],
    error: "endsBeforeStart",
  });
export type PartDraft = z.input<typeof partInputSchema>;
export type PartInput = z.output<typeof partInputSchema>;
export type PartDraftOf<Kind extends PartKind> = Extract<PartDraft, { kind: Kind }>;

export const pageInputSchema = z
  .object({
    /** The state that was edited: somebody may have saved another one since. */
    version: z.string().max(40),
    look: z.enum(PAGE_LOOKS),
    accent: z.string().refine(isHexColor),
    parts: z.array(partInputSchema).max(partLimits.parts),
  })
  .refine(({ parts }) => new Set(parts.map((part) => part.id)).size === parts.length)
  .refine(({ parts }) => parts.filter((part) => part.kind === "link" && part.standsOut).length < 2)
  // It plays all there is.
  .refine(({ parts }) => parts.filter((part) => part.kind === "listen").length < 2);
export type PageInput = z.output<typeof pageInputSchema>;

/** What is wrong with a part: a word of `forms.errors` or of the editor for each field. */
export type PartErrors = Partial<Record<string, string>>;

/** Every part as it is stored, or what is wrong in which one. */
export function readParts(
  drafts: readonly PartDraft[],
): { ok: true; parts: PartInput[] } | { ok: false; errors: Record<string, PartErrors> } {
  const parts: PartInput[] = [];
  const errors: Record<string, PartErrors> = {};
  for (const draft of drafts) {
    const read = partInputSchema.safeParse(draft);
    if (read.success) {
      parts.push(read.data);
      continue;
    }
    const wrong: PartErrors = {};
    // The first thing that is wrong with a field is the one to show.
    for (const { path, message } of read.error.issues) wrong[path.join(".")] ??= message;
    errors[draft.id] = wrong;
  }
  return Object.keys(errors).length === 0 ? { ok: true, parts } : { ok: false, errors };
}

/** What a stored part looks like in the fields. */
export function draftOf(part: PagePart & { trackId: string | null }): PartDraft {
  const { id, isOn } = part;
  const shared = { id, isOn, showFrom: part.showFrom ?? "", hideAfter: part.hideAfter ?? "" };
  const title = part.title ?? "";
  const note = part.note ?? "";
  switch (part.kind) {
    case "link":
      return {
        ...shared,
        kind: "link",
        title,
        note,
        url: part.url ?? "",
        standsOut: part.standsOut,
        picture: "keep",
      };
    case "release":
      return { ...shared, kind: "release", trackId: part.trackId ?? "", note };
    case "shows":
      return {
        ...shared,
        kind: "shows",
        title,
        shows: part.shows.map(({ date, place, city, url: tickets }) => ({
          date,
          place,
          city: city ?? "",
          url: tickets ?? "",
        })),
      };
    case "text":
      return { ...shared, kind: "text", title, note };
    case "booking":
      return { ...shared, kind: "booking", title, email: part.email ?? "" };
    case "listen":
      return { ...shared, kind: "listen", title };
  }
}

/** A draft after a save that opened short links: with the addresses that are stored now. */
export function withOpenedLinks(
  draft: PartDraft,
  opened: Readonly<Record<string, string>>,
): PartDraft {
  const full = (typed: string): string => opened[address(typed)] ?? typed;
  if (draft.kind === "link") return { ...draft, url: full(draft.url) };
  if (draft.kind !== "shows") return draft;
  return { ...draft, shows: draft.shows.map((show) => ({ ...show, url: full(show.url) })) };
}

/** A track the artist can put on the page, or one that is on it already. */
export interface EditorTrack extends PartTrack {
  trackId: string;
  artworkUrl: string | null;
}

/**
 * A track for the part that plays shorts, which is out or has a short. It is
 * heard only with both, and only under the name of the artist's profile.
 */
export interface ListenTrack {
  trackId: string;
  title: string;
  /** Null when it is heard; else the first thing that keeps it away. */
  missing: "notOut" | "otherName" | null;
  heard: HeardTrack | null;
}

/** Visitors do not get it. It can be stored from before links were checked. */
const isPrivate = (draft: PartDraft): boolean =>
  draft.kind === "link" && isPrivateLink(address(draft.url));

/** Stands in the preview for a link that is not typed yet. Nobody can follow it there. */
const NOT_TYPED_YET = "https://example.com/";

/** A draft as a part for the preview, which shows what is there while the rest is typed. */
export function previewPart(
  draft: PartDraft,
  {
    picture,
    track,
    heard,
  }: { picture: string | null; track: EditorTrack | null; heard: HeardTrack[] },
): PagePart {
  const typed = {
    title: "title" in draft ? draft.title.trim() || null : null,
    note: "note" in draft ? draft.note.trim() || null : null,
  };
  return {
    id: draft.id,
    kind: draft.kind,
    isOn: draft.isOn,
    standsOut: draft.kind === "link" && draft.standsOut,
    showFrom: draft.showFrom || null,
    hideAfter: draft.hideAfter || null,
    ...typed,
    url:
      draft.kind === "link" && !isPrivate(draft)
        ? (url.safeParse(draft.url).data ?? NOT_TYPED_YET)
        : null,
    email: draft.kind === "booking" ? draft.email || "-" : null,
    shows: draft.kind === "shows" ? readyShows(draft) : [],
    picture: draft.kind === "release" ? (track?.artworkUrl ?? null) : picture,
    track,
    heard: draft.kind === "listen" ? heard : [],
  };
}

/** The dates of a draft that are complete. As on the page, a wrong link for tickets hides no date. */
const readyShows = (draft: PartDraftOf<"shows">) =>
  draft.shows.flatMap((typed) => {
    const tickets = urlIfAny.safeParse(typed.url).success ? typed.url : "";
    const read = show.safeParse({ ...typed, url: tickets });
    return read.success ? [read.data] : [];
  });

/** Why a part is not on the page today, or what is special about it. */
export type PartStanding =
  | {
      is:
        "off" | "empty" | "privateLink" | "notOut" | "noDates" | "noSound" | "standsOut" | "shown";
    }
  | { is: "waits" | "over" | "until"; day: string };

export function standingOf(
  draft: PartDraft,
  {
    track,
    hasSound,
    today,
    now,
  }: { track: EditorTrack | null; hasSound: boolean; today: string; now: Date },
): PartStanding {
  if (!draft.isOn) return { is: "off" };
  if (isPrivate(draft)) return { is: "privateLink" };
  if (draft.kind === "release" && track === null) return { is: "empty" };
  if (draft.kind === "release" && !track?.isOut) return { is: "notOut" };
  if (draft.kind === "shows" && comingShows(readyShows(draft), now).length === 0) {
    return { is: "noDates" };
  }
  if (draft.kind === "listen" && !hasSound) return { is: "noSound" };
  const days = { showFrom: draft.showFrom || null, hideAfter: draft.hideAfter || null };
  if (!isShownOn({ isOn: true, ...days }, today)) {
    return days.showFrom !== null && days.showFrom > today
      ? { is: "waits", day: days.showFrom }
      : { is: "over", day: draft.hideAfter };
  }
  if (draft.kind === "link" && draft.standsOut) return { is: "standsOut" };
  return days.hideAfter === null ? { is: "shown" } : { is: "until", day: days.hideAfter };
}

/** A link's own picture: a small square, for a row and for the glow behind the page. */
export const partPictureLimits = { sizePx: 256, maxBytes: 100 * 1024 } as const;

/** Next.js takes 1 MB with one press. New pictures together stay well below that. */
export const MAX_NEW_PICTURES_BYTES = 800 * 1024;
