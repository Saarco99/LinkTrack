import { describe, expect, it } from "vitest";
import { catalogCsv, catalogTrackTotals, type CatalogPersonTrack } from "./catalog-results";

// Fictional people only (CLAUDE.md §9).

function row(change: Partial<CatalogPersonTrack>): CatalogPersonTrack {
  return {
    contactId: "mara",
    name: "Mara Example",
    trackId: "night-drive",
    trackName: "Night Drive",
    plays: 0,
    maxDepthPercent: 0,
    downloads: 0,
    willPlay: null,
    ...change,
  };
}

describe("catalogTrackTotals", () => {
  it("counts each person once per track, however often they played it", () => {
    const totals = catalogTrackTotals([
      row({ plays: 3, maxDepthPercent: 100, downloads: 1, willPlay: "yes" }),
      row({ contactId: "theo", name: "Theo Example", plays: 1, maxDepthPercent: 50 }),
      row({ contactId: "ines", name: "Ines Example", willPlay: "no" }),
    ]);
    expect(totals).toEqual([
      {
        trackId: "night-drive",
        trackName: "Night Drive",
        listeners: 2,
        plays: 4,
        averageDepthPercent: 75,
        downloads: 1,
        answers: { yes: 1, maybe: 0, no: 1 },
      },
    ]);
  });

  it("leaves a play whose share nobody knows out of the average", () => {
    const old = row({ contactId: "theo", plays: 1, maxDepthPercent: 0 });
    const [mixed] = catalogTrackTotals([row({ plays: 1, maxDepthPercent: 40 }), old]);
    expect(mixed).toMatchObject({ listeners: 2, averageDepthPercent: 40 });
    const [unknown] = catalogTrackTotals([old]);
    expect(unknown).toMatchObject({ listeners: 1, averageDepthPercent: 0 });
  });

  it("keeps the tracks in the order they come", () => {
    const totals = catalogTrackTotals([
      row({ trackId: "b", trackName: "Harbour Lights" }),
      row({ trackId: "a", trackName: "Night Drive" }),
    ]);
    expect(totals.map((total) => total.trackName)).toEqual(["Harbour Lights", "Night Drive"]);
    expect(totals[0]?.averageDepthPercent).toBeNull();
  });
});

describe("catalogCsv", () => {
  it("writes no share for a play whose share nobody knows", () => {
    const words = { headers: ["Heard"], willPlay: () => "" };
    expect(catalogCsv([row({ plays: 1 })], words)).toContain('"Night Drive","1","","0"');
    expect(catalogCsv([row({})], words)).toContain('"Night Drive","0","0%","0"');
  });

  it("writes one row per person and track, safe for spreadsheets", () => {
    const csv = catalogCsv(
      [row({ name: "=Mara", plays: 2, maxDepthPercent: 75, downloads: 1, willPlay: "maybe" })],
      {
        headers: ["Person", "Track", "Plays", "Heard", "Downloads", "Will play"],
        willPlay: (answer) => (answer === "maybe" ? "Maybe" : answer),
      },
    );
    expect(csv).toBe(
      '"Person","Track","Plays","Heard","Downloads","Will play"\r\n' +
        `"'=Mara","Night Drive","2","75%","1","Maybe"\r\n`,
    );
  });
});
