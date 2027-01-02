import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { createTranslator } from "use-intl/core";
import { expect, it, vi } from "vitest";
import messages from "@/i18n/messages/en.json";

const { tracksToAdd } = vi.hoisted(() => ({ tracksToAdd: vi.fn() }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
}));
vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: "pool.private.add" | "tracks.pool") =>
    createTranslator({ locale: "en", messages, namespace }),
}));
vi.mock("@/server/auth/session", () => ({
  requirePrivatePools: async () => ({
    user: { id: "nova" },
    membership: { workspaceId: "ws-1" },
  }),
}));
vi.mock("@/server/services/private-pool-tracks", () => ({ tracksToAdd }));
vi.mock("@/server/services/marked-downloads", () => ({ marksAreOn: async () => true }));
vi.mock("../../pool-head", () => ({ PoolHead: () => null }));
vi.mock("../../pool-of", () => ({ poolOf: async () => ({ id: "pool-1" }) }));
vi.mock("../../track-actions", () => ({ addTrackAction: vi.fn() }));
vi.mock("./add-track-form", () => ({
  AddTrackForm: ({ first }: { first: string }) => createElement("p", null, `first: ${first}.`),
}));

const { default: AddTrackPage } = await import("./page");

const ready = { trackId: "ready", title: "Night Drive", version: null, problem: null };
const idea = { trackId: "idea", title: "Only an idea", version: null, problem: "no_file" };

async function open(track?: string): Promise<string> {
  const page = await AddTrackPage({
    params: Promise.resolve({ poolId: "pool-1" }),
    searchParams: Promise.resolve(track === undefined ? {} : { track }),
  });
  const html = await new Response(await renderToReadableStream(page)).text();
  return html.replaceAll("<!-- -->", "");
}

it("has no page for somebody who may not add a track", async () => {
  tracksToAdd.mockResolvedValue(null);
  await expect(open()).rejects.toThrow("not found");
});

it("begins with the track they came from, or says at once why that one cannot go in", async () => {
  tracksToAdd.mockResolvedValue({ closed: null, tracks: [ready, idea] });
  const nothing = await open();
  expect(nothing).toContain("first: .");
  expect(nothing).not.toMatch(/<details[^>]* open/);
  expect(await open("ready")).toContain("first: ready.");

  const why = await open("idea");
  expect(why).toContain("first: .");
  expect(why).toMatch(/<details[^>]* open/);
  expect(why).toContain("Upload its audio file first.");
});
