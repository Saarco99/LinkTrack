import "server-only";
import { randomBytes } from "node:crypto";
import { cache } from "react";
import { isPictureId } from "@/server/domain/artist-picture";
import { isLogoSize, LOGO_CONTENT_TYPES, logoLimits } from "@/server/domain/listening-logo";
import type { LookInput, SavedLook } from "@/server/domain/listening-look";
import { cleanLogo } from "@/server/domain/picture-container";
import {
  deleteListeningLook,
  findLogo,
  getListeningLook,
  storeListeningLook,
  type LogoChange,
  type NewLogo,
} from "@/server/repositories/listening-look";
import { newStorageKey, writeUpload } from "@/server/storage/uploads";
import { openListenLink } from "./listening";
import { hasBenefit } from "./plans";
import { publicImageResponse, removeImageFile } from "./public-image";
import { openReportLink } from "./track-report";

/**
 * The look recipients see now: the saved one while the plan includes it, else
 * null, which is LinkTrack's own. The plan is checked on every page, so a plan
 * that ends or starts counts at once, and nothing saved is ever deleted.
 */
export async function shownLook(
  workspaceId: string,
  now?: Date,
  plansOn?: boolean,
): Promise<SavedLook | null> {
  const look = await getListeningLook(workspaceId);
  if (!look) return null;
  return (await hasBenefit(workspaceId, "ownLook", now, plansOn)) ? look : null;
}

/*
 * The look behind a recipient's address. Malformed, unknown, expired and
 * revoked links all give null, so their pages look the same for every artist
 * (CLAUDE.md §10). The layout and the page ask within one request; `cache`
 * makes that one lookup.
 */
export const lookOfListenToken = cache(async (token: string): Promise<SavedLook | null> => {
  const link = await openListenLink(token);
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

export type SaveLookResult =
  { ok: true } | { ok: false; error: "plan_needed" | "logo_invalid" | "not_found" };

/** Saves colours and logo together, for a plan that includes it. */
export async function saveListeningLook(
  workspaceId: string,
  input: LookInput,
  now?: Date,
  plansOn?: boolean,
): Promise<SaveLookResult> {
  if (!(await hasBenefit(workspaceId, "ownLook", now, plansOn))) {
    return { ok: false, error: "plan_needed" };
  }
  let logo: LogoChange = input.logoChange === "remove" ? null : "keep";
  if (input.logoChange === "replace") {
    const kept = input.logo ? await keepLogo(workspaceId, input.logo, input.logoTone) : null;
    if (!kept) return { ok: false, error: "logo_invalid" };
    logo = kept;
  }
  const newKey = logo !== null && logo !== "keep" ? logo.storageKey : null;
  let saved: Awaited<ReturnType<typeof storeListeningLook>>;
  try {
    saved = await storeListeningLook(workspaceId, input, logo);
  } catch (error) {
    if (newKey !== null) await removeImageFile(newKey);
    throw error;
  }
  if (!saved) {
    if (newKey !== null) await removeImageFile(newKey);
    return { ok: false, error: "not_found" };
  }
  if (saved.unusedKey !== null) await removeImageFile(saved.unusedKey);
  return { ok: true };
}

/** Back to the LinkTrack look. Open to every plan: it only takes something away. */
export async function removeListeningLook(workspaceId: string): Promise<void> {
  const removed = await deleteListeningLook(workspaceId);
  if (removed && removed.unusedKey !== null) await removeImageFile(removed.unusedKey);
}

/** The logo for its public URL. */
export async function artistLogoResponse(publicId: string): Promise<Response> {
  return publicImageResponse(isPictureId(publicId) ? await findLogo(publicId) : null);
}
