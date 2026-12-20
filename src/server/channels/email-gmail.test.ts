import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { deliveryModeOf } from "@/server/domain/message-state";
import {
  AccessTokenCache,
  checkGmailAccess,
  EmailGmailAdapter,
  type GmailAccount,
} from "./email-gmail";
import { composeEmail } from "./email-smtp";
import { googleEndpoints, type GoogleClient } from "./gmail-api";
import type { OutgoingMessage } from "./types";

// No real Google calls, ever: a fake answers every request.
// Fictional people and example.com addresses only (CLAUDE.md §9).

const now = new Date("2026-12-20T10:00:00Z");
const account: GmailAccount = {
  id: randomUUID(),
  fromName: "Nova Lights",
  fromEmail: "nova@example.com",
  refreshToken: "refresh-1",
};

function outgoing(overrides: Partial<OutgoingMessage> = {}): OutgoingMessage {
  return {
    messageId: randomUUID(),
    to: { address: "avery@example.com", name: "Avery Example" },
    subject: "New track for you",
    body: "Hi Avery,\n\nhere it is: https://promo.example.com/l/TOKEN\n\nOpt out: https://promo.example.com/u/TOKEN",
    headers: { "List-Unsubscribe": "<https://promo.example.com/u/TOKEN>" },
    ...overrides,
  };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

type Route = (url: string, init: RequestInit | undefined) => Response;

function fakeGoogle(route: Route) {
  const requests: { path: string; init: RequestInit | undefined }[] = [];
  const client: GoogleClient = {
    clientId: "client-id",
    clientSecret: "client-secret",
    endpoints: googleEndpoints("http://localhost:3999"),
    fetch: async (url, init) => {
      const path = new URL(String(url)).pathname;
      requests.push({ path, init });
      return route(path, init);
    },
  };
  const sent = () =>
    requests
      .filter((request) => request.path.endsWith("/send"))
      .map((request) => {
        const body = JSON.parse(String(request.init?.body)) as { raw: string };
        return {
          raw: Buffer.from(body.raw, "base64url").toString("utf8"),
          authorization: new Headers(request.init?.headers).get("Authorization"),
        };
      });
  const tokenRequests = () => requests.filter((request) => request.path === "/token").length;
  return { client, requests, sent, tokenRequests };
}

let tokenNumber = 0;
const issueToken = () => json(200, { access_token: `access-${++tokenNumber}`, expires_in: 3600 });

function adapter(google: ReturnType<typeof fakeGoogle>, tokens = new AccessTokenCache()) {
  return new EmailGmailAdapter(account, {
    client: google.client,
    tokens,
    now: () => now,
    sleep: async () => undefined,
  });
}

// Everything but the Date header, which MailComposer sets to the current time.
const withoutDate = (raw: string) =>
  raw
    .split("\r\n")
    .filter((line) => !line.startsWith("Date:"))
    .join("\r\n");

describe("EmailGmailAdapter", () => {
  it("is the automatic email channel", () => {
    const gmail = adapter(fakeGoogle(() => json(200, {})));
    expect(gmail.channel).toBe("email");
    expect(gmail.mode).toBe(deliveryModeOf("email"));
  });

  it("sends exactly the message the SMTP path builds, and the same Message-ID", async () => {
    const google = fakeGoogle((path) =>
      path === "/token" ? issueToken() : json(200, { id: "1" }),
    );
    const message = outgoing();
    const outcome = await adapter(google).send(message);
    expect(outcome).toEqual({
      kind: "sent",
      providerMessageId: `<${message.messageId}@example.com>`,
    });
    const [sent] = google.sent();
    const smtp = (await composeEmail(account, message)).toString("utf8");
    expect(withoutDate(sent?.raw ?? "")).toBe(withoutDate(smtp));
    expect(sent?.raw).toContain(`Message-ID: <${message.messageId}@example.com>`);
    expect(sent?.raw).toContain("List-Unsubscribe: <https://promo.example.com/u/TOKEN>");
    expect(sent?.raw).toContain("Content-Type: text/plain");
    expect(sent?.raw).not.toContain("text/html");
  });

  it("refreshes the access token once and reuses it for the next email", async () => {
    const google = fakeGoogle((path) =>
      path === "/token" ? issueToken() : json(200, { id: "1" }),
    );
    const tokens = new AccessTokenCache();
    await adapter(google, tokens).send(outgoing());
    await adapter(google, tokens).send(outgoing());
    expect(google.tokenRequests()).toBe(1);
    const [first, second] = google.sent();
    expect(first?.authorization).toBe(second?.authorization);
  });

  it("gets a fresh token and tries once more when Gmail says the token is stale", async () => {
    let sends = 0;
    const google = fakeGoogle((path) => {
      if (path === "/token") return issueToken();
      sends += 1;
      return sends === 1
        ? json(401, { error: { code: 401, errors: [{ reason: "authError" }] } })
        : json(200, {});
    });
    expect(await adapter(google).send(outgoing())).toMatchObject({ kind: "sent" });
    expect(google.tokenRequests()).toBe(2);
    const [first, second] = google.sent();
    expect(first?.authorization).not.toBe(second?.authorization);
  });

  it("pauses with 'connect again' when Google refuses the refresh token", async () => {
    const google = fakeGoogle(() => json(400, { error: "invalid_grant" }));
    expect(await adapter(google).send(outgoing())).toEqual({
      kind: "not_delivered",
      code: "access_revoked",
    });
    expect(google.sent()).toHaveLength(0);
  });

  it("pauses when the access stays refused after a fresh token", async () => {
    const google = fakeGoogle((path) =>
      path === "/token" ? issueToken() : json(401, { error: { code: 401 } }),
    );
    expect(await adapter(google).send(outgoing())).toMatchObject({
      kind: "not_delivered",
      code: "access_revoked",
    });
    expect(google.sent()).toHaveLength(2);
  });

  it("waits for Google when it cannot be reached for a token", async () => {
    const google = fakeGoogle(() => json(503, {}));
    expect(await adapter(google).send(outgoing())).toEqual({
      kind: "not_delivered",
      code: "unreachable",
    });
  });

  it("passes Gmail's sending limit on as a wait, not a bounce", async () => {
    const google = fakeGoogle((path) =>
      path === "/token" ? issueToken() : json(429, { error: { code: 429 } }),
    );
    expect(await adapter(google).send(outgoing())).toEqual({
      kind: "temporary",
      code: "rate_limited",
      replyCode: 429,
    });
  });

  it("never sends again on its own when the connection broke mid-send", async () => {
    const google = fakeGoogle((path) => {
      if (path === "/token") return issueToken();
      throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
    });
    expect(await adapter(google).send(outgoing())).toEqual({
      kind: "unknown",
      code: "connection_lost",
    });
    expect(google.sent()).toHaveLength(1);
  });

  it("refuses a disconnected account and an invalid message without calling Google", async () => {
    const google = fakeGoogle(() => json(200, {}));
    const disconnected = new EmailGmailAdapter(
      { ...account, refreshToken: null },
      { client: google.client, tokens: new AccessTokenCache() },
    );
    expect(await disconnected.send(outgoing())).toEqual({
      kind: "not_delivered",
      code: "access_revoked",
    });
    expect(await adapter(google).send(outgoing({ subject: "two\nlines" }))).toEqual({
      kind: "rejected",
      code: "invalid_message",
    });
    expect(google.requests).toHaveLength(0);
  });
});

describe("checkGmailAccess", () => {
  const deps = (google: ReturnType<typeof fakeGoogle>) => ({
    client: google.client,
    tokens: new AccessTokenCache(),
    now: () => now,
    sleep: async () => undefined,
  });

  it("is ok while Google issues tokens, and sends nothing", async () => {
    const google = fakeGoogle(() => issueToken());
    expect(await checkGmailAccess(account, deps(google))).toBe("ok");
    expect(google.sent()).toHaveLength(0);
  });

  it("reports a withdrawn access and an unreachable Google", async () => {
    expect(
      await checkGmailAccess(
        account,
        deps(fakeGoogle(() => json(400, { error: "invalid_grant" }))),
      ),
    ).toBe("auth_failed");
    expect(await checkGmailAccess(account, deps(fakeGoogle(() => json(500, {}))))).toBe(
      "unreachable",
    );
    expect(
      await checkGmailAccess(
        { ...account, refreshToken: null },
        deps(fakeGoogle(() => json(200, {}))),
      ),
    ).toBe("auth_failed");
  });
});
