import { describe, expect, it } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import {
  createContactWith,
  createDeliveredRecipient,
  newIdentifiers,
  optOutAudit,
  setArtistName,
  suppressionRows,
} from "@tests/integration/opt-out-fixtures";
import { generateListenToken } from "@/server/crypto/tokens";
import { optOutByListenToken, optOutSenderName } from "./opt-out";

const HOUR = 3_600_000;

describe("optOutByListenToken", () => {
  it("records the recipient's opt-out from the listening page", async () => {
    const workspaceId = await createWorkspace();
    const identifiers = newIdentifiers();
    const contactId = await createContactWith(workspaceId, identifiers);
    const { token } = await createDeliveredRecipient(workspaceId, contactId, {
      toAddress: identifiers.email,
    });

    await optOutByListenToken(token, "listening_page");
    const rows = await suppressionRows(workspaceId);
    expect(rows).toHaveLength(5);
    expect(new Set(rows.map((row) => row.source))).toEqual(new Set(["listening_page"]));
    expect(await optOutAudit(workspaceId)).toMatchObject([
      { actorKind: "recipient", entityId: contactId, meta: { source: "listening_page" } },
    ]);
  });

  it("ignores unknown and malformed tokens without failing", async () => {
    await expect(
      optOutByListenToken(generateListenToken().token, "listening_page"),
    ).resolves.toBeUndefined();
    await expect(optOutByListenToken("not-a-token", "listening_page")).resolves.toBeUndefined();
  });
});

describe("optOutSenderName", () => {
  it("names the artist only while the listening link is open", async () => {
    const workspaceId = await createWorkspace();
    await setArtistName(workspaceId, "Nova Lights");
    const contactId = await createContactWith(workspaceId, newIdentifiers());
    const open = await createDeliveredRecipient(workspaceId, contactId);
    const expired = await createDeliveredRecipient(
      workspaceId,
      await createContactWith(workspaceId, newIdentifiers()),
      { expiresAt: new Date(Date.now() - HOUR) },
    );
    const revoked = await createDeliveredRecipient(
      workspaceId,
      await createContactWith(workspaceId, newIdentifiers()),
      { revokedAt: new Date(Date.now() - HOUR) },
    );

    expect(await optOutSenderName(open.token)).toBe("Nova Lights");
    // Expired, revoked and unknown tokens look the same (CLAUDE.md §10).
    expect(await optOutSenderName(expired.token)).toBeNull();
    expect(await optOutSenderName(revoked.token)).toBeNull();
    expect(await optOutSenderName(generateListenToken().token)).toBeNull();
    expect(await optOutSenderName("not-a-token")).toBeNull();
  });

  it("returns null when the artist has no profile yet", async () => {
    const workspaceId = await createWorkspace();
    const contactId = await createContactWith(workspaceId, newIdentifiers());
    const { token } = await createDeliveredRecipient(workspaceId, contactId);
    expect(await optOutSenderName(token)).toBeNull();
  });
});
