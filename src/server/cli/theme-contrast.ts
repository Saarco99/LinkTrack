import {
  APP_ACCENTS,
  APP_THEMES,
  contrastChecks,
  type AppAccent,
  type AppTheme,
} from "@/server/domain/app-theme";

// Prints the contrast of every theme as Markdown tables, for a PR or a review:
// `pnpm theme:contrast`. The same checks run in app-theme.test.ts; this exits
// with 1 when one of them fails, and names it.

const ACCENT_CHOICES: (AppAccent | null)[] = [null, ...APP_ACCENTS];
const NAMES: Record<AppTheme, string> = {
  studio: "Studio",
  daylight: "Daylight",
  midnight: "Midnight",
  contrast: "High contrast",
};

const ratio = (value: number) => `${value.toFixed(2)}:1`;

function main() {
  const lines: string[] = [];
  const failures: string[] = [];
  lines.push("| Theme | Lowest text | Needed | Lowest other part | Needed | Pairs × accents |");
  lines.push("|---|---|---|---|---|---|");
  const details: string[] = [];

  for (const theme of APP_THEMES) {
    const own = contrastChecks(theme, null);
    const all = ACCENT_CHOICES.map((accent) => ({ accent, checks: contrastChecks(theme, accent) }));
    for (const { accent, checks } of all) {
      for (const check of checks) {
        if (check.ratio < check.minimum) {
          failures.push(`${theme}/${accent ?? "own"}: ${check.name} ${ratio(check.ratio)}`);
        }
      }
    }
    const lowest = (kind: "text" | "ui") => {
      const found = all.flatMap(({ checks }) => checks).filter((check) => check.kind === kind);
      return {
        ratio: Math.min(...found.map((check) => check.ratio)),
        minimum: found[0]?.minimum ?? 0,
      };
    };
    const [text, ui] = [lowest("text"), lowest("ui")];
    lines.push(
      `| ${NAMES[theme]} | ${ratio(text.ratio)} | ${text.minimum}:1 | ${ratio(ui.ratio)} | ${ui.minimum}:1 | ${own.length} × ${ACCENT_CHOICES.length} |`,
    );

    details.push("", `### ${NAMES[theme]}`, "");
    details.push(
      "| Pair | Theme's own accent | Lowest with any accent | Needed |",
      "|---|---|---|---|",
    );
    own.forEach((check, index) => {
      const worst = Math.min(...all.map(({ checks }) => checks[index]?.ratio ?? Infinity));
      details.push(
        `| ${check.name} | ${ratio(check.ratio)} | ${ratio(worst)} | ${check.minimum}:1 |`,
      );
    });
  }

  process.stdout.write(`${[...lines, ...details].join("\n")}\n`);
  if (failures.length > 0) {
    process.stderr.write(`\nFailing:\n${failures.join("\n")}\n`);
    process.exitCode = 1;
  }
}

main();
