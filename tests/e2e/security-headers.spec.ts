import { expect, test } from "@playwright/test";

// Defence in depth for every app page (security assessment 2026-12-18,
// finding 2). Listening pages send their own stricter set; HSTS is added by
// the HTTPS proxy (deploy/Caddyfile), not the app.
for (const path of ["/", "/sign-in", "/sign-up"]) {
  test(`${path} tells browsers not to sniff, frame or leak the address`, async ({ request }) => {
    const response = await request.get(path);
    const headers = response.headers();
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  });
}

test("listening pages keep their own no-referrer policy, sent once", async ({ request }) => {
  const response = await request.get("/l/not-a-real-token-aaaaaa");
  const headers = response.headersArray().filter((h) => h.name.toLowerCase() === "referrer-policy");
  expect(headers.map((h) => h.value)).toEqual(["no-referrer"]);
});
