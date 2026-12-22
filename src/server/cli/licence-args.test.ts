import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseKeygenArgs, parseSignArgs } from "./licence-args";

const repo = "/work/linktrack";

describe("parseKeygenArgs", () => {
  it("takes a folder outside the repository", () => {
    expect(parseKeygenArgs(["--out", "/safe/licence"], repo)).toEqual({
      ok: true,
      args: { out: "/safe/licence" },
    });
  });

  it.each([[[]], [["--out", "keys"]], [["--out", "/work/linktrack/keys"]], [["--out", repo]]])(
    "refuses %j (missing or inside the repository)",
    (argv) => {
      expect(parseKeygenArgs(argv, repo).ok).toBe(false);
    },
  );
});

describe("parseSignArgs", () => {
  const base = ["--key", "/safe/licence/private-key.pem", "--licensee", "Example Records"];

  it("signs for a host, with no end and no account limit by default", () => {
    expect(parseSignArgs([...base, "--host", "LinkTrack.app"], "2026-12-22")).toEqual({
      ok: true,
      args: {
        key: path.resolve("/safe/licence/private-key.pem"),
        payload: {
          v: 1,
          licensee: "Example Records",
          host: "linktrack.app",
          issuedAt: "2026-12-22",
          expiresAt: null,
          maxAccounts: null,
          features: ["accounts", "plans"],
        },
      },
    });
  });

  it("takes an account limit and a last day", () => {
    const parsed = parseSignArgs(
      [...base, "--host", "music.example.com", "--max-accounts", "25", "--expires", "2027-12-31"],
      "2026-12-22",
    );
    expect(parsed).toMatchObject({
      ok: true,
      args: { payload: { maxAccounts: 25, expiresAt: "2027-12-31" } },
    });
  });

  it.each([
    [["--licensee", "X", "--host", "a.example"]],
    [[...base]],
    [[...base, "--host", "https://linktrack.app"]],
    [[...base, "--host", "a.example", "--max-accounts", "0"]],
    [[...base, "--host", "a.example", "--expires", "31-12-2027"]],
    [[...base, "--host", "a.example", "--expires", "2026-12-01"]],
    [[...base, "--host", "a.example", "--unknown"]],
  ])("refuses %j", (argv) => {
    expect(parseSignArgs(argv, "2026-12-22").ok).toBe(false);
  });
});
