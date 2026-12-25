import { describe, expect, it } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import {
  createContactWith,
  createDeliveredRecipient,
  createUser,
  newIdentifiers,
  suppressionRows,
} from "@tests/integration/opt-out-fixtures";
import { generateListenToken } from "@/server/crypto/tokens";
import { eraseContact } from "@/server/repositories/contacts";
import { GET, POST } from "./route";

const HOUR = 3_600_000;

function oneClick(token: string) {
  return POST(
    new Request(`https://promo.example.com/l/${token}/unsubscribe`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "List-Unsubscribe=One-Click",
    }),
    { params: Promise.resolve({ token }) },
  );
}

async function expectSameAnswer(response: Response) {
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(await response.text()).toBe("");
}

describe("POST /l/{token}/unsubscribe", () => {
  it.each([
    ["an open link", {}],
    ["an expired link", { expiresAt: new Date(Date.now() - HOUR) }],
    ["a revoked link", { revokedAt: new Date(Date.now() - HOUR) }],
  ])("opts the recipient out on every channel from %s", async (_name, link) => {
    const workspaceId = await createWorkspace();
    const identifiers = newIdentifiers();
    const contactId = await createContactWith(workspaceId, identifiers);
    const { token } = await createDeliveredRecipient(workspaceId, contactId, {
      toAddress: identifiers.email,
      ...link,
    });

    await expectSameAnswer(await oneClick(token));
    const rows = await suppressionRows(workspaceId);
    expect(rows.map((row) => row.channel).sort()).toEqual([
      "email",
      "instagram",
      "soundcloud",
      "trackstack",
      "whatsapp",
    ]);
    expect(new Set(rows.map((row) => row.source))).toEqual(new Set(["unsubscribe_link"]));

    // A provider retrying the POST changes nothing.
    await expectSameAnswer(await oneClick(token));
    expect(await suppressionRows(workspaceId)).toHaveLength(5);
  });

  it("answers unknown and malformed tokens exactly like valid ones", async () => {
    await expectSameAnswer(await oneClick(generateListenToken().token));
    await expectSameAnswer(await oneClick("not-a-token"));
  });

  it("answers the same when the contact was erased, and writes nothing", async () => {
    const workspaceId = await createWorkspace();
    const contactId = await createContactWith(workspaceId, newIdentifiers());
    const { token } = await createDeliveredRecipient(workspaceId, contactId);
    await eraseContact(workspaceId, contactId, await createUser());

    await expectSameAnswer(await oneClick(token));
    expect(await suppressionRows(workspaceId)).toEqual([]);
  });
});

describe("GET /l/{token}/unsubscribe", () => {
  it("sends a browser to the confirmation page without opting out", async () => {
    const workspaceId = await createWorkspace();
    const contactId = await createContactWith(workspaceId, newIdentifiers());
    const { token } = await createDeliveredRecipient(workspaceId, contactId);

    const response = await GET(new Request(`https://promo.example.com/l/${token}/unsubscribe`), {
      params: Promise.resolve({ token }),
    });
    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe(`/l/${token}/opt-out`);
    expect(await suppressionRows(workspaceId)).toEqual([]);
  });
});
