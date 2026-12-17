import { describe, expect, it, vi } from "vitest";
import { createTranslator } from "use-intl/core";
import {
  BROWSER_HEADERS,
  createListenFixture,
  SOUNDCLOUD_SECRET_URL,
} from "@tests/integration/listening-fixtures";
import messages from "@/i18n/messages/en.json";
import { signListenSession } from "@/server/crypto/listening";
import { POST } from "./route";

// Route handlers get their translator from the request; here it is the English one.
vi.mock("next-intl/server", () => ({
  getTranslations: (namespace: "listen.soundcloud") =>
    Promise.resolve(createTranslator({ locale: "en", messages, namespace })),
}));

const APP_ORIGIN = "http://localhost:3000";

function post(token: string, body: string, headers: Record<string, string>) {
  return POST(
    new Request(`${APP_ORIGIN}/l/${token}/soundcloud/open`, {
      method: "POST",
      headers: {
        ...BROWSER_HEADERS,
        "content-length": String(Buffer.byteLength(body)),
        ...headers,
      },
      body,
    }),
    { params: Promise.resolve({ token }) },
  );
}

async function openFixture() {
  return createListenFixture({
    stream: { kind: "soundcloud_secret", url: SOUNDCLOUD_SECRET_URL, soundcloudTrackId: "4242" },
  });
}

describe("POST /l/{token}/soundcloud/open", () => {
  it("answers the page's script with the SoundCloud URL", async () => {
    const fixture = await openFixture();
    const sid = signListenSession(fixture.linkId, new Date(Date.now() - 1000));
    const response = await post(fixture.token, JSON.stringify({ sid, visible: true }), {
      "content-type": "text/plain;charset=UTF-8",
      origin: APP_ORIGIN,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ url: SOUNDCLOUD_SECRET_URL });
  });

  it("answers the no-JavaScript form with a page holding the link", async () => {
    const fixture = await openFixture();
    const sid = signListenSession(fixture.linkId);
    const response = await post(fixture.token, new URLSearchParams({ sid }).toString(), {
      "content-type": "application/x-www-form-urlencoded",
      origin: APP_ORIGIN,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    const html = await response.text();
    expect(html).toContain(`href="${SOUNDCLOUD_SECRET_URL}"`);
    expect(html).toContain("Continue to SoundCloud");
  });

  it("gives the same empty 404 to closed links, other sites and bad bodies", async () => {
    const fixture = await openFixture();
    const expired = await createListenFixture({
      state: "expired",
      stream: { kind: "soundcloud_secret", url: SOUNDCLOUD_SECRET_URL, soundcloudTrackId: "4242" },
    });
    const sid = signListenSession(fixture.linkId);
    const json = JSON.stringify({ sid, visible: true });
    const responses = [
      await post(expired.token, json, { origin: APP_ORIGIN }),
      await post((await createListenFixture()).token, json, { origin: APP_ORIGIN }),
      await post(fixture.token, json, { origin: "https://elsewhere.example.com" }),
      await post(fixture.token, "{", { origin: APP_ORIGIN }),
      await post(fixture.token, JSON.stringify({ sid, visible: true, url: "x" }), {}),
      await post(fixture.token, "x".repeat(2000), {}),
    ];
    for (const response of responses) {
      expect(response.status).toBe(404);
      expect(await response.text()).toBe("");
    }
  });
});
