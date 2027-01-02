import { NextIntlClientProvider } from "next-intl";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import messages from "@/i18n/messages/en.json";
import type { DownloadStep } from "../../feed/use-downloads";

const downloads = vi.hoisted(() => ({ steps: new Map<string, unknown>() }));
vi.mock("../../actions", () => ({ downloadAccessAction: vi.fn() }));
vi.mock("../track-actions", () => ({ privateDownloadAccessAction: vi.fn() }));
vi.mock("../../feed/use-downloads", async (original) => ({
  ...(await original<typeof import("../../feed/use-downloads")>()),
  useDownloads: () => ({ steps: downloads.steps, start: vi.fn(), forget: vi.fn() }),
}));

const { DownloadButton } = await import("./download-button");

/** The row of a track whose window is closed, while its download stands there. */
function row(step?: DownloadStep): string {
  if (step) downloads.steps.set("place-1", step);
  const button = createElement(DownloadButton, {
    placeId: "place-1",
    title: "Night Drive",
    offer: { format: "mp3", marked: true },
    listenerName: "Mara",
  });
  return renderToStaticMarkup(
    createElement(
      NextIntlClientProvider,
      { locale: "en", messages, timeZone: "UTC" } as never,
      button,
    ),
  );
}
beforeEach(() => downloads.steps.clear());

const BUTTON = 'aria-label="Download Night Drive"';

it("keeps the button that the focus comes back to, whatever became of the download", () => {
  expect(row()).toContain(BUTTON);
  for (const step of [
    { preparing: null },
    { file: "/file" },
    { refused: { state: "used_up", until: new Date() } },
    "not_prepared",
    "failed",
    "gone",
  ] satisfies DownloadStep[]) {
    expect(row(step)).toContain(BUTTON);
  }
});

it("says how it goes once the window is closed", () => {
  const making = row({ preparing: { ahead: 0, percent: 40, secondsLeft: 20 } });
  expect(making).toContain("Making your copy of Night Drive");
  expect(making).toContain("About 20 seconds left");
  expect(row({ file: "/file" })).toContain("The download of Night Drive has started.");
  const lost = row("failed");
  expect(lost).toContain("The download of Night Drive did not come.");
  expect(lost).toContain("Why");
});
