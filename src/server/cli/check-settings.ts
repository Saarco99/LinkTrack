import { text } from "node:stream/consumers";
import { settingsProblems } from "./stack-settings";

// Checks the settings of the whole Docker stack without starting it, so that
// an update can stop before it touches the running site. The server scripts
// run it (check_settings in scripts/server/common.sh):
// `docker compose config --format json | docker compose run --rm --no-deps -T
// migrate node dist/check-settings.cjs`.

function parseJson(input: string): unknown {
  try {
    return JSON.parse(input);
  } catch {
    // The parser's own message quotes the text, which holds secrets.
    return undefined;
  }
}

async function main() {
  const problems = settingsProblems(parseJson(await text(process.stdin)));
  if (problems.length === 0) return;
  process.stderr.write(`${problems.map((problem) => `  - ${problem}`).join("\n")}\n`);
  process.exitCode = 1;
}

void main();
