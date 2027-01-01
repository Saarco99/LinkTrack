import { NextRequest } from "next/server";
import { expect, it } from "vitest";
import { noticeLinkResponse } from "./notice-link";
import { NOTICE_PATHS, noticePathOr } from "./notice-paths";

const home = (kept?: string, headers: Record<string, string> = {}) =>
  new NextRequest("http://localhost:3000/dashboard", {
    headers: {
      ...headers,
      ...(kept === undefined ? {} : { cookie: `linktrack-notice=${encodeURIComponent(kept)}` }),
    },
  });
const goesTo = (response: Response | null) =>
  response?.headers.get("location")?.replace("http://localhost:3000", "") ?? null;

it("leads from Home to the page of the notification, once", () => {
  const message = "/sent?message=1c7d5a6f-4b9a-4e5c-8b62-2a2d3e4f5a61";
  for (const path of [...NOTICE_PATHS, message]) {
    const response = noticeLinkResponse(home(path));
    expect(goesTo(response), path).toBe(path === "/dashboard" ? null : path);
    expect(response?.headers.get("set-cookie")).toMatch(/^linktrack-notice=; Path=\/dashboard;/);
  }
  expect(noticeLinkResponse(home())).toBeNull();
});

it("waits for somebody who really opens Home", () => {
  expect(noticeLinkResponse(home("/sent", { "next-router-prefetch": "1" }))).toBeNull();
});

it.each([
  "https://evil.example.com/",
  "//evil.example.com",
  "/\\evil.example.com",
  "javascript:alert(1)",
  "/admin",
  "/api/auth/sign-out",
  "/sent/../admin",
  "/sent?message=1",
  "/sent?message=1c7d5a6f-4b9a-4e5c-8b62-2a2d3e4f5a61&to=/admin",
  "/sent?message=1c7d5a6f-4b9a-4e5c-8b62-2a2d3e4f5a61\n",
  "",
])("knows no way to %s", (value) => {
  expect(noticePathOr(value)).toBeNull();
  expect(goesTo(noticeLinkResponse(home(value)))).toBeNull();
});
