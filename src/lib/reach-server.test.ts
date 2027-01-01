import { notFound, redirect } from "next/navigation";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchOrUnavailable, reachServer, serverAnswers } from "./reach-server";

describe("reachServer", () => {
  it("gives the answer", async () => {
    expect(await reachServer(async () => ({ status: "saved" }))).toEqual({
      reached: true,
      answer: { status: "saved" },
    });
    // Many actions answer with nothing, which is an answer too.
    expect(await reachServer(async () => undefined)).toEqual({ reached: true, answer: undefined });
  });

  it.each([
    ["no connection", () => Promise.reject(new TypeError("Failed to fetch"))],
    [
      "a server that is restarting",
      () => Promise.reject(new Error("An unexpected response was received from the server.")),
    ],
    ["an error on the server", () => Promise.reject(Object.assign(new Error(), { digest: "123" }))],
    [
      "a failure before the request",
      () => {
        throw new Error("not sent");
      },
    ],
  ])("turns %s into a result", async (_, ask) => {
    expect(await reachServer<unknown>(ask)).toEqual({ reached: false });
  });

  it("lets a redirect and a page that is not found through", async () => {
    await expect(reachServer(async () => redirect("/dashboard"))).rejects.toMatchObject({
      digest: expect.stringMatching(/^NEXT_REDIRECT;.*\/dashboard/),
    });
    await expect(reachServer(async () => notFound())).rejects.toMatchObject({
      digest: expect.stringContaining("404"),
    });
  });
});

describe("serverAnswers", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is true only for a server that is well", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response("{}"));
    vi.stubGlobal("fetch", fetch);
    expect(await serverAnswers()).toBe(true);
    fetch.mockResolvedValueOnce(new Response("{}", { status: 503 }));
    expect(await serverAnswers()).toBe(false);
    fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await serverAnswers()).toBe(false);
  });
});

describe("fetchOrUnavailable", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("answers 503 when nothing came back, and passes everything else on", async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetch);
    expect((await fetchOrUnavailable("/api/auth/sign-in/email")).status).toBe(503);
    fetch.mockResolvedValueOnce(new Response(null, { status: 401 }));
    const answer = await fetchOrUnavailable("/api/auth/sign-in/email", { method: "POST" });
    expect(answer.status).toBe(401);
    expect(fetch).toHaveBeenLastCalledWith("/api/auth/sign-in/email", { method: "POST" });
  });
});
