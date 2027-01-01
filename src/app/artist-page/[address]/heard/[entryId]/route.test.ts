import { expect, it, vi } from "vitest";

const countPagePlay = vi.hoisted(() => vi.fn());
vi.mock("@/server/services/artist-page-visits", () => ({ countPagePlay }));
vi.mock("@/server/auth/session", () => ({ findMember: () => Promise.resolve(null) }));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://linktrack.example.com/" }) }));
const { POST } = await import("./route");

const send = async (site: string) => {
  const response = await POST(
    new Request("https://linktrack.example.com/@nova/heard/t1", {
      method: "POST",
      headers: { "x-forwarded-for": "203.0.113.9", "user-agent": "B", "sec-fetch-site": site },
    }),
    { params: Promise.resolve({ address: "nova", entryId: "t1" }) },
  );
  return [response.status, await response.text()];
};

// Who is refused is in visit/route.test.ts.
it("counts what the page says was heard, and gives another site the same answer", async () => {
  expect(await send("cross-site")).toEqual([204, ""]);
  expect(countPagePlay).not.toHaveBeenCalled();
  expect(await send("same-origin")).toEqual([204, ""]);
  expect(countPagePlay).toHaveBeenCalledExactlyOnceWith({
    address: "nova",
    entryId: "t1",
    ip: "203.0.113.9",
    userAgent: "B",
    ownWorkspaceId: null,
  });
});
