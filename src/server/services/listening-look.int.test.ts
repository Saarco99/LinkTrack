import { randomBytes } from "node:crypto";
import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import {
  createSubscription,
  createTrack,
  createWorkspace,
  expectPgError,
} from "@tests/integration/fixtures";
import { createListenFixture } from "@tests/integration/listening-fixtures";
import { GET } from "@/app/artist-logo/[logoId]/route";
import { generateListenToken } from "@/server/crypto/tokens";
import { db } from "@/server/db/client";
import { PG_CHECK_VIOLATION } from "@/server/db/errors";
import { listeningLook, trackReportLink } from "@/server/db/schema";
import { lookInputSchema, type LookInput } from "@/server/domain/listening-look";
import { DEFAULT_STYLE } from "@/server/domain/listening-style";
import { grantPlan, revokeGrant } from "@/server/repositories/billing";
import { getListeningLook } from "@/server/repositories/listening-look";
import { workspaceUploadBytes } from "@/server/repositories/storage-usage";
import {
  lookOfListenToken,
  lookOfReportToken,
  removeListeningLook,
  saveListeningLook,
  shownLook,
} from "./listening-look";

const now = new Date();
const DAY = 86_400_000;
const uploadsDir = process.env.UPLOADS_DIR ?? "";

/** A PNG's parts with a size in them. The server never decodes the pixels. */
function png(width: number, height: number, ...extra: Buffer[]): Blob {
  const part = (name: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    return Buffer.concat([length, Buffer.from(name, "latin1"), data, Buffer.alloc(4, 7)]);
  };
  const size = Buffer.alloc(13, 8);
  size.writeUInt32BE(width, 0);
  size.writeUInt32BE(height, 4);
  return new Blob([
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      part("IHDR", size),
      ...extra.map((text) => part("tEXt", text)),
      part("IDAT", Buffer.alloc(40, 3)),
      part("IEND", Buffer.alloc(0)),
    ]),
  ]);
}

const look = (changes: Partial<LookInput> = {}): LookInput => ({
  accent: "#5ad1ff",
  background: "night",
  logoChange: "keep",
  logoTone: "any",
  ...changes,
});
const withLogo = (logo: Blob = png(320, 96)) =>
  look({ logoChange: "replace", logo, logoTone: "light" });

async function filesOf(workspaceId: string): Promise<string[]> {
  try {
    return await readdir(path.join(uploadsDir, workspaceId));
  } catch {
    return [];
  }
}

const getRoute = (logoId: string) =>
  GET(new Request(`http://localhost:3000/artist-logo/${logoId}`), {
    params: Promise.resolve({ logoId }),
  });

const give = (workspaceId: string, endsAt: Date | null = null) =>
  grantPlan({ workspaceId, plan: "pro", endsAt, note: "Beta tester", grantedBy: null });

afterAll(async () => {
  await rm(uploadsDir, { recursive: true, force: true });
});

describe("the plan", () => {
  it("lets nobody on Basic save a look, not even a part of one", async () => {
    const workspaceId = await createWorkspace();
    for (const input of [look(), withLogo(), look({ logoChange: "remove" })]) {
      expect(await saveListeningLook(workspaceId, input, now, true)).toEqual({
        ok: false,
        error: "plan_needed",
      });
    }
    expect(await getListeningLook(workspaceId)).toBeNull();
    expect(await filesOf(workspaceId)).toEqual([]);
  });

  it.each(["pro", "max"] as const)("lets %s save one and shows it", async (plan) => {
    const workspaceId = await createWorkspace();
    await createSubscription(workspaceId, { plan, status: "active" });
    expect(await saveListeningLook(workspaceId, look(), now, true)).toEqual({ ok: true });
    expect(await shownLook(workspaceId, now, true)).toEqual({
      accent: "#5ad1ff",
      background: "night",
      logo: null,
      style: DEFAULT_STYLE,
    });
  });

  it("hides the look the moment the plan ends, keeps it, and shows it again with the plan", async () => {
    const workspaceId = await createWorkspace();
    const endsAt = new Date(now.getTime() + DAY);
    await give(workspaceId, endsAt);
    expect(await saveListeningLook(workspaceId, withLogo(), now, true)).toEqual({ ok: true });
    const saved = await getListeningLook(workspaceId);
    expect(await shownLook(workspaceId, now, true)).toEqual(saved);

    expect(await shownLook(workspaceId, endsAt, true)).toBeNull();
    await revokeGrant(workspaceId);
    expect(await shownLook(workspaceId, now, true)).toBeNull();
    expect(await getListeningLook(workspaceId)).toEqual(saved);
    expect(await filesOf(workspaceId)).toHaveLength(1);
    // Going back to the LinkTrack look needs no plan; changing the look does.
    expect(await saveListeningLook(workspaceId, look(), now, true)).toMatchObject({ ok: false });

    await give(workspaceId);
    expect(await shownLook(workspaceId, now, true)).toEqual(saved);
  });

  it("is not asked for on a server without plans", async () => {
    const workspaceId = await createWorkspace();
    expect(await saveListeningLook(workspaceId, look(), now, false)).toEqual({ ok: true });
    expect(await shownLook(workspaceId, now, false)).not.toBeNull();
  });
});

describe("the logo", () => {
  it("is kept without its metadata, counted, and served by a random id", async () => {
    const workspaceId = await createWorkspace();
    const dirty = png(320, 96, Buffer.from("Author\0Nova Lights, 52.3676N 4.9041E"));
    expect(await saveListeningLook(workspaceId, withLogo(dirty))).toEqual({ ok: true });
    const logo = (await getListeningLook(workspaceId))?.logo;
    expect(logo).toMatchObject({ width: 320, height: 96, tone: "light" });
    expect(logo?.id).toMatch(/^[A-Za-z0-9_-]{22}$/);

    const response = await getRoute(logo?.id ?? "");
    expect(response.status).toBe(200);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-type": "image/png",
      "cache-control": "private, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
      "cross-origin-resource-policy": "same-origin",
      "content-security-policy": "default-src 'none'; sandbox",
    });
    const stored = Buffer.from(await response.arrayBuffer());
    expect(stored).toEqual(Buffer.from(await png(320, 96).arrayBuffer()));
    expect(await workspaceUploadBytes(workspaceId)).toBe(stored.length);
  });

  it("is refused when it is not a small WebP or PNG, and nothing is saved", async () => {
    const workspaceId = await createWorkspace();
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="96"/>';
    for (const file of [
      new Blob([svg], { type: "image/png" }),
      new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16])]),
      png(4000, 96),
      png(320, 2000),
      png(320, 2),
    ]) {
      expect(await saveListeningLook(workspaceId, withLogo(file))).toEqual({
        ok: false,
        error: "logo_invalid",
      });
    }
    expect(await getListeningLook(workspaceId)).toBeNull();
    expect(await filesOf(workspaceId)).toEqual([]);
  });

  it("stays when only colours change, and its file goes when it is replaced or removed", async () => {
    const workspaceId = await createWorkspace();
    await saveListeningLook(workspaceId, withLogo());
    const first = (await getListeningLook(workspaceId))?.logo;
    await saveListeningLook(workspaceId, look({ accent: "#c6ff3d", background: "black" }));
    expect(await getListeningLook(workspaceId)).toEqual({
      accent: "#c6ff3d",
      background: "black",
      logo: first,
      style: DEFAULT_STYLE,
    });

    await saveListeningLook(workspaceId, withLogo(png(200, 200)));
    const second = (await getListeningLook(workspaceId))?.logo;
    expect(second?.id).not.toBe(first?.id);
    expect(await filesOf(workspaceId)).toHaveLength(1);
    expect((await getRoute(first?.id ?? "")).status).toBe(404);

    await saveListeningLook(workspaceId, look({ logoChange: "remove" }));
    expect((await getListeningLook(workspaceId))?.logo).toBeNull();
    expect(await filesOf(workspaceId)).toEqual([]);

    await saveListeningLook(workspaceId, withLogo());
    await removeListeningLook(workspaceId);
    expect(await getListeningLook(workspaceId)).toBeNull();
    expect(await filesOf(workspaceId)).toEqual([]);
  });

  it("cannot be probed for: every id that is none gets the same answer", async () => {
    const workspaceId = await createWorkspace();
    await saveListeningLook(workspaceId, withLogo());
    for (const id of [randomBytes(16).toString("base64url"), workspaceId, "..%2F..%2Fetc", ""]) {
      const response = await getRoute(id);
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.text()).toBe("");
    }
  });
});

describe("workspaces", () => {
  it("never share a look, and saving or removing one leaves the other alone", async () => {
    const [mine, other] = [await createWorkspace("A"), await createWorkspace("B")];
    await saveListeningLook(mine, withLogo());
    expect(await shownLook(other)).toBeNull();
    await saveListeningLook(other, look({ accent: "#be0a4c", background: "white" }));
    await removeListeningLook(other);
    expect(await shownLook(mine)).toMatchObject({ accent: "#5ad1ff", background: "night" });
    expect(await filesOf(mine)).toHaveLength(1);

    const gone = "00000000-0000-4000-8000-000000000000";
    expect(await saveListeningLook(gone, withLogo())).toEqual({ ok: false, error: "not_found" });
    expect(await filesOf(gone)).toEqual([]);
  });
});

describe("recipient links", () => {
  it("show the look while open, and nothing of it once closed", async () => {
    const workspaceId = await createWorkspace();
    await saveListeningLook(workspaceId, withLogo());
    const tokenOf = async (state: "open" | "expired" | "revoked") =>
      (await createListenFixture({ workspaceId, state })).token;

    expect(await lookOfListenToken(await tokenOf("open"))).toMatchObject({ accent: "#5ad1ff" });
    for (const token of [
      await tokenOf("expired"),
      await tokenOf("revoked"),
      generateListenToken().token,
      "not-a-token",
    ]) {
      expect(await lookOfListenToken(token)).toBeNull();
    }
  });

  it("show it on shared reports by the same rule", async () => {
    const workspaceId = await createWorkspace();
    await saveListeningLook(workspaceId, look());
    const trackId = await createTrack(workspaceId);
    const report = async (revokedAt: Date | null) => {
      const { token, hash } = generateListenToken();
      await db()
        .insert(trackReportLink)
        .values({ workspaceId, trackId, tokenHash: hash, revokedAt });
      return lookOfReportToken(token);
    };
    expect(await report(null)).toMatchObject({ background: "night" });
    expect(await report(now)).toBeNull();
  });
});

describe("the database", () => {
  it("holds nothing but a colour, whoever writes it", async () => {
    const workspaceId = await createWorkspace();
    for (const accent of ["red", "#FFF", "#5ad1ff;}body{display:none", "#5AD1FF"]) {
      await expectPgError(
        db()
          .insert(listeningLook)
          .values({ workspaceId, accent: accent as "#000000", background: "night" }),
        PG_CHECK_VIOLATION,
      );
    }
    // Half a logo is not possible either.
    await expectPgError(
      db()
        .insert(listeningLook)
        .values({ workspaceId, accent: "#5ad1ff", background: "night", logoPublicId: "x" }),
      PG_CHECK_VIOLATION,
    );
    const rows = await db()
      .select()
      .from(listeningLook)
      .where(eq(listeningLook.workspaceId, workspaceId));
    expect(rows).toEqual([]);
  });

  it("gets its colours through the same check as the form", () => {
    expect(lookInputSchema.safeParse({ ...look(), accent: "#5ad1ff;" }).success).toBe(false);
  });
});
