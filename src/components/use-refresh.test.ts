import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

/** These refresh right after the server has answered. */
const AFTER_AN_ANSWER = [
  "src/app/(app)/campaigns/[campaignId]/review/approval-unknown.tsx",
  "src/app/(app)/settings/profile/picture-editor.tsx",
  "src/app/(app)/settings/security/two-factor-settings.tsx",
  "src/app/(app)/tracks/[trackId]/audio-upload.tsx",
  "src/components/notifications/use-visit.ts",
  "src/components/uploads/upload-widget.tsx",
];

it("is the only other way to refresh, or a page without a connection is lost", () => {
  const root = path.resolve(import.meta.dirname, "../..");
  const files = globSync("src/**/*.{ts,tsx}", { cwd: root })
    .filter((file) => !/\.test\.tsx?$/.test(file))
    .filter((file) => /\brouter\.refresh\(/.test(readFileSync(path.join(root, file), "utf8")));
  expect(files.sort()).toEqual([...AFTER_AN_ANSWER, "src/components/use-refresh.ts"].sort());
});
