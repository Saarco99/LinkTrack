import { beforeEach, expect, it, vi } from "vitest";

const countPageVisit = vi.hoisted(() => vi.fn());
const findMember = vi.hoisted(() => vi.fn());
vi.mock("@/server/services/artist-page-visits", () => ({ countPageVisit }));
vi.mock("@/server/auth/session", () => ({ findMember }));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://linktrack.example.com/" }) }));
const { POST } = await import("./route");

const send = (headers: Record<string, string>) =>
  POST(
    new Request("https://linktrack.example.com/@nova/visit", {
      method: "POST",
      headers: { "x-forwarded-for": "203.0.113.9", "user-agent": "Browser", ...headers },
    }),
    { params: Promise.resolve({ address: "nova" }) },
  );

beforeEach(() => {
  vi.clearAllMocks();
  findMember.mockResolvedValue(null);
});

it.each<[string, Record<string, string>]>([
  ["the page", { "sec-fetch-site": "same-origin" }],
  ["the page in an older browser", { origin: "https://linktrack.example.com" }],
])("counts a visit that %s tells of", async (_name, headers) => {
  const response = await send(headers);
  expect([response.status, await response.text()]).toEqual([204, ""]);
  expect(countPageVisit).toHaveBeenCalledExactlyOnceWith({
    address: "nova",
    ip: "203.0.113.9",
    userAgent: "Browser",
    ownWorkspaceId: null,
  });
});

it.each<[string, Record<string, string>]>([
  ["another site", { "sec-fetch-site": "cross-site", origin: "https://other.example.com" }],
  // What a browser says wins over an address that anybody can write.
  [
    "another site that says it is us",
    { "sec-fetch-site": "cross-site", origin: "https://linktrack.example.com" },
  ],
  ["a subdomain", { "sec-fetch-site": "same-site" }],
  ["another site in an older browser", { origin: "https://other.example.com" }],
  ["a program", {}],
])("gives %s the same answer, and asks the database nothing", async (_name, headers) => {
  const response = await send(headers);
  expect([response.status, await response.text()]).toEqual([204, ""]);
  expect(findMember).not.toHaveBeenCalled();
  expect(countPageVisit).not.toHaveBeenCalled();
});

it("says whose workspace looks at the page", async () => {
  findMember.mockResolvedValue({ membership: { workspaceId: "w1" } });
  await send({ "sec-fetch-site": "same-origin" });
  expect(countPageVisit).toHaveBeenCalledWith(expect.objectContaining({ ownWorkspaceId: "w1" }));
});
