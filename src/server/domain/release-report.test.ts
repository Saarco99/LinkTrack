import { describe, expect, it } from "vitest";
import {
  reportTrackName,
  summarizeReleaseTracks,
  type ReleaseReportMessage,
  type ReportTrack,
  type TrackListening,
} from "./release-report";

const track = (id: string, title: string): ReportTrack => ({
  id,
  title,
  version: null,
  removed: false,
});
const TRACKS = [track("a", "Night Drive"), track("b", "Slow Tide")];

const heard = (values: Partial<TrackListening>): TrackListening => ({
  plays: 0,
  maxDepthPercent: 0,
  completed: false,
  downloads: 0,
  willPlay: null,
  ...values,
});

const message = (
  recipientName: string,
  tracks: Record<string, TrackListening>,
  rest: Partial<ReleaseReportMessage> = {},
): ReleaseReportMessage => ({
  recipientName,
  state: "sent",
  tracks: new Map(Object.entries(tracks)),
  favoriteTrackId: null,
  ...rest,
});

describe("summarizeReleaseTracks", () => {
  it("counts people per track, never their repeat plays", () => {
    const [first, second] = summarizeReleaseTracks(TRACKS, [
      message(
        "Avery",
        { a: heard({ plays: 5, maxDepthPercent: 100, completed: true, willPlay: "yes" }) },
        { favoriteTrackId: "a" },
      ),
      message("Mara", {
        a: heard({ plays: 1, maxDepthPercent: 25, willPlay: "maybe" }),
        b: heard({ plays: 1, maxDepthPercent: 50, downloads: 2 }),
      }),
    ]);
    expect(first).toMatchObject({
      played: 2,
      completed: 1,
      downloaded: 0,
      willPlay: 1,
      favorites: 1,
    });
    expect(first?.listeners.map((listener) => listener.name)).toEqual(["Avery", "Mara"]);
    expect(second).toMatchObject({
      played: 1,
      completed: 0,
      downloaded: 1,
      willPlay: 0,
      favorites: 0,
    });
  });

  it("leaves out messages that never went out and people who did nothing", () => {
    const [first] = summarizeReleaseTracks(TRACKS, [
      message("Draft", { a: heard({ plays: 1 }) }, { state: "draft" }),
      message("Quiet", {}),
    ]);
    expect(first).toMatchObject({ played: 0, listeners: [] });
  });

  it("does not read an answer or a download as a play", () => {
    const [first] = summarizeReleaseTracks(TRACKS, [
      message("Jonas", { a: heard({ willPlay: "yes", downloads: 1 }) }),
    ]);
    expect(first).toMatchObject({ played: 0, willPlay: 1, downloaded: 1 });
    expect(first?.listeners).toHaveLength(1);
  });
});

it("names a track with its version", () => {
  expect(reportTrackName({ title: "Night Drive", version: "Extended Mix" })).toBe(
    "Night Drive (Extended Mix)",
  );
  expect(reportTrackName({ title: "Night Drive", version: null })).toBe("Night Drive");
});
