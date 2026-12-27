import "server-only";
import { randomBytes } from "node:crypto";
import { cache } from "react";
import {
  isPictureId,
  PICTURE_CONTENT_TYPES,
  PICTURE_EXTENSIONS,
} from "@/server/domain/artist-picture";
import { isLogoSize, LOGO_CONTENT_TYPES, logoLimits } from "@/server/domain/listening-logo";
import type { LookInput, SavedLook } from "@/server/domain/listening-look";
import {
  backdropLimits,
  isBackdropSize,
  shownStyleOf,
  type StyleInput,
} from "@/server/domain/listening-style";
import { benefitsUsedBy, type PageWords } from "@/server/domain/page-words";
import { cleanLogo, cleanPicture } from "@/server/domain/picture-container";
import {
  deleteListeningLook,
  findBackdrop,
  findLogo,
  getListeningLook,
  storeListeningLook,
  type BackdropChange,
  type LogoChange,
  type NewBackdrop,
  type NewLogo,
} from "@/server/repositories/listening-look";
import { newStorageKey, writeUpload } from "@/server/storage/uploads";
import { openCatalogLinkForRender } from "./catalog";
import { openListenLinkForRender } from "./listening";
import { hasBenefit } from "./plans";
import { publicImageResponse, removeImageFile } from "./public-image";
import { openReportLink } from "./track-report";

/**
 * The look recipients see now: the saved one while the plan includes it, else
 * null, which is LinkTrack's own. The plan is checked on every page, so a plan
 * that ends or starts counts at once, and nothing saved is ever deleted. The
 * font and the background are a benefit of their own, checked the same way.
 */
export async function shownLook(
  workspaceId: string,
  now?: Date,
  plansOn?: boolean,
): Promise<SavedLook | null> {
  const look = await getListeningLook(workspaceId);
  if (!look) return null;
  const [ownLook, pageStyle] = await Promise.all([
    hasBenefit(workspaceId, "ownLook", now, plansOn),
    hasBenefit(workspaceId, "pageStyle", now, plansOn),
  ]);
  return ownLook ? { ...look, style: shownStyleOf(look.style, pageStyle) } : null;
}

/*
 * The look behind a recipient's address. Malformed, unknown, expired and
 * revoked links all give null, so their pages look the same for every artist
 * (CLAUDE.md §10). The layout and the page ask within one request; `cache`
 * makes that one lookup.
 */
export const lookOfListenToken = cache(async (token: string): Promise<SavedLook | null> => {
  const link = await openListenLinkForRender(token);
  return link && shownLook(link.workspaceId);
});

export const lookOfCatalogToken = cache(async (token: string): Promise<SavedLook | null> => {
  const link = await openCatalogLinkForRender(token);
  return link && shownLook(link.workspaceId);
});

export const lookOfReportToken = cache(async (token: string): Promise<SavedLook | null> => {
  const link = await openReportLink(token);
  return link && shownLook(link.workspaceId);
});

/**
 * Keeps the logo the artist's browser trimmed, shrank and re-encoded. Like the
 * profile picture, the server does not trust that step: it checks the format
 * by its bytes and the size in pixels, and drops everything but the image.
 */
async function keepLogo(
  workspaceId: string,
  file: Blob,
  tone: LookInput["logoTone"],
): Promise<NewLogo | null> {
  const logo = cleanLogo(new Uint8Array(await file.arrayBuffer()));
  if (!logo || !isLogoSize(logo)) return null;
  const written = await writeUpload(new Blob([new Uint8Array(logo.bytes)]).stream(), {
    maxBytes: logoLimits.maxBytes,
    keyFor: () => newStorageKey(workspaceId, logo.format),
  });
  if (!written.ok) return null;
  return {
    id: randomBytes(16).toString("base64url"),
    width: logo.width,
    height: logo.height,
    tone,
    storageKey: written.key,
    contentType: LOGO_CONTENT_TYPES[logo.format],
    sizeBytes: written.sizeBytes,
  };
}

/**
 * Keeps the background picture the artist's browser shrank and re-encoded,
 * checked the same way as the logo: by its bytes and its size in pixels.
 */
async function keepBackdrop(workspaceId: string, file: Blob): Promise<NewBackdrop | null> {
  const picture = cleanPicture(new Uint8Array(await file.arrayBuffer()));
  if (!picture || !isBackdropSize(picture)) return null;
  const written = await writeUpload(new Blob([new Uint8Array(picture.bytes)]).stream(), {
    maxBytes: backdropLimits.maxBytes,
    keyFor: () => newStorageKey(workspaceId, PICTURE_EXTENSIONS[picture.format]),
  });
  if (!written.ok) return null;
  return {
    id: randomBytes(16).toString("base64url"),
    width: picture.width,
    height: picture.height,
    storageKey: written.key,
    contentType: PICTURE_CONTENT_TYPES[picture.format],
    sizeBytes: written.sizeBytes,
  };
}

export type SaveLookResult =
  | { ok: true }
  | {
      ok: false;
      error: "plan_needed" | "logo_invalid" | "backdrop_invalid" | "not_found";
    };

/** What one save of the Listening page settings carries. Left out: the style or the words stay as they are. */
export type LookSave = LookInput & { style?: StyleInput; words?: PageWords };

/**
 * Saves colours, logo, style and words together, for a plan that includes
 * everything that is used. Otherwise nothing at all is saved.
 */
export async function saveListeningLook(
  workspaceId: string,
  input: LookSave,
  now?: Date,
  plansOn?: boolean,
): Promise<SaveLookResult> {
  const used = benefitsUsedBy(
    {
      font: input.style?.headingFont ?? "pixel",
      backdrop: input.style?.backdrop ?? "plain",
    },
    input.words ?? {},
  );
  const included = await Promise.all(
    used.map((benefit) => hasBenefit(workspaceId, benefit, now, plansOn)),
  );
  if (included.includes(false)) return { ok: false, error: "plan_needed" };

  const newKeys: string[] = [];
  const dropNew = () => Promise.all(newKeys.map(removeImageFile));
  let logo: LogoChange = input.logoChange === "remove" ? null : "keep";
  if (input.logoChange === "replace") {
    const kept = input.logo ? await keepLogo(workspaceId, input.logo, input.logoTone) : null;
    if (!kept) return { ok: false, error: "logo_invalid" };
    logo = kept;
    newKeys.push(kept.storageKey);
  }
  let backdrop: BackdropChange | null = null;
  if (input.style) {
    const { backdrop: kind, backdropChange, backdropPicture } = input.style;
    if (kind !== "picture") backdrop = { kind };
    else if (backdropChange === "keep") backdrop = { kind, picture: "keep" };
    else {
      const kept = backdropPicture ? await keepBackdrop(workspaceId, backdropPicture) : null;
      if (!kept) {
        await dropNew();
        return { ok: false, error: "backdrop_invalid" };
      }
      backdrop = { kind, picture: kept };
      newKeys.push(kept.storageKey);
    }
  }

  let saved: Awaited<ReturnType<typeof storeListeningLook>>;
  try {
    saved = await storeListeningLook(workspaceId, {
      colors: input,
      logo,
      ...(input.style && backdrop ? { style: { font: input.style.headingFont, backdrop } } : {}),
      ...(input.words ? { words: input.words } : {}),
    });
  } catch (error) {
    await dropNew();
    throw error;
  }
  if (!saved.ok) {
    await dropNew();
    return { ok: false, error: saved.error === "no_backdrop" ? "backdrop_invalid" : saved.error };
  }
  await Promise.all(saved.unusedKeys.map(removeImageFile));
  return { ok: true };
}

/**
 * Back to the LinkTrack look: colours, logo, font and background. Open to
 * every plan: it only takes something away. The words are not part of the
 * look and stay.
 */
export async function removeListeningLook(workspaceId: string): Promise<void> {
  const removed = await deleteListeningLook(workspaceId);
  if (removed) await Promise.all(removed.unusedKeys.map(removeImageFile));
}

/** The logo for its public URL. */
export async function artistLogoResponse(publicId: string): Promise<Response> {
  return publicImageResponse(isPictureId(publicId) ? await findLogo(publicId) : null);
}

/** The background picture for its public URL. */
export async function artistBackdropResponse(publicId: string): Promise<Response> {
  return publicImageResponse(isPictureId(publicId) ? await findBackdrop(publicId) : null);
}
