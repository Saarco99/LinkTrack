import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Page } from "@playwright/test";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "@/server/db/schema";
import { DEFAULT_ACCENT, type PageLook } from "@/server/domain/artist-page/looks";
import { E2E_DATABASE_URL, E2E_MAIL_DATABASE_URL, E2E_UPLOADS_DIR } from "../config";

// Fictional people and example.com addresses only.

type NewPart = Omit<typeof schema.artistPagePart.$inferInsert, "workspaceId" | "position">;

export interface NewArtistPage {
  name?: string;
  bio?: string | null;
  links?: schema.ArtistLinks;
  look?: PageLook;
  picture?: Buffer | null;
  parts?: NewPart[];
  admin?: boolean;
  secondInstance?: boolean;
}

/** Works on the database of the instance that the page is on. */
export async function withDatabase<T>(
  work: (db: ReturnType<typeof drizzle<typeof schema>>) => Promise<T>,
  secondInstance = false,
): Promise<T> {
  const pool = new Pool({
    connectionString: secondInstance ? E2E_MAIL_DATABASE_URL : E2E_DATABASE_URL,
    max: 2,
  });
  try {
    return await work(drizzle({ client: pool, schema, casing: "snake_case" }));
  } finally {
    await pool.end();
  }
}

async function storeFile(workspaceId: string, bytes: Buffer) {
  const key = `${workspaceId}/${randomUUID()}.webp`;
  await mkdir(path.join(E2E_UPLOADS_DIR, workspaceId), { recursive: true });
  await writeFile(path.join(E2E_UPLOADS_DIR, key), bytes);
  return { key, id: randomBytes(16).toString("base64url"), size: bytes.length };
}

/** An artist with a page that is on. `{picture}` of a link is stored next to it. */
export async function createArtistPage(page: NewArtistPage = {}) {
  return withDatabase(async (db) => {
    const address = `nova-${randomUUID().slice(0, 8)}`;
    const name = page.name ?? "Nova Lights";
    const [workspace] = await db
      .insert(schema.workspace)
      .values({ name })
      .returning({ id: schema.workspace.id });
    const workspaceId = workspace!.id;
    const [owner] = await db
      .insert(schema.user)
      .values({
        name,
        email: `artist-${randomUUID()}@example.com`,
        emailVerified: true,
        platformRole: page.admin ? "admin" : null,
      })
      .returning({ id: schema.user.id });
    await db
      .insert(schema.workspaceMember)
      .values({ workspaceId, userId: owner!.id, role: "owner" });
    await db
      .insert(schema.artistProfile)
      .values({ workspaceId, displayName: name, bio: page.bio, links: page.links ?? {} });
    if (page.picture) {
      const file = await storeFile(workspaceId, page.picture);
      await db.insert(schema.artistPicture).values({
        workspaceId,
        publicId: file.id,
        storageKey: file.key,
        contentType: "image/webp",
        sizeBytes: file.size,
      });
    }
    await db
      .insert(schema.artistPage)
      .values({ workspaceId, look: page.look, accent: DEFAULT_ACCENT, isOn: true, wasOn: true });
    await db.insert(schema.artistPageAddress).values({ workspaceId, address });
    const parts = page.parts ?? [];
    if (parts.length > 0) {
      await db
        .insert(schema.artistPagePart)
        .values(parts.map((part, position) => ({ ...part, workspaceId, position })));
    }
    return { workspaceId, userId: owner!.id, address, path: `/@${address}` };
  }, page.secondInstance);
}

/** The columns of a link's own picture. */
export async function linkPicture(bytes: Buffer): Promise<Partial<NewPart>> {
  const file = await storeFile(randomUUID(), bytes);
  return {
    pictureId: file.id,
    pictureStorageKey: file.key,
    pictureContentType: "image/webp",
    pictureSizeBytes: file.size,
  };
}

/** A small square in two colours, as the artist's browser would send it. */
export async function squarePicture(page: Page): Promise<Buffer> {
  const data = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 512;
    const context = canvas.getContext("2d")!;
    const sky = context.createLinearGradient(0, 0, 0, 512);
    sky.addColorStop(0, "#2a1450");
    sky.addColorStop(1, "#ff8a4c");
    context.fillStyle = sky;
    context.fillRect(0, 0, 512, 512);
    context.fillStyle = "#ffd166";
    context.beginPath();
    context.arc(256, 230, 120, 0, 7);
    context.fill();
    return canvas.toDataURL("image/webp", 0.8);
  });
  return Buffer.from(data.slice(data.indexOf(",") + 1), "base64");
}
