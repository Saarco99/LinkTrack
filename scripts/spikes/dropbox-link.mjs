// Spike: can a Dropbox shared link be streamed in an <audio> element on the
// listening page, with seeking and listen-depth events? Re-run whenever Dropbox
// changes. Use a throwaway, non-confidential audio file.
//
//   DROPBOX_URL='https://www.dropbox.com/scl/fi/.../demo.mp3?rlkey=...&dl=0' node scripts/spikes/dropbox-link.mjs
//
// Only hosts, statuses and headers are printed: paths and query strings (which
// carry the link key) are never written out.
import { createServer } from "node:http";
import { chromium } from "@playwright/test";

const input = process.env.DROPBOX_URL;
if (!input) {
  process.stderr.write("Set DROPBOX_URL to a Dropbox shared link.\n");
  process.exit(2);
}

/** Keeps every existing parameter (rlkey included) and asks Dropbox to render inline. */
function toRawUrl(link) {
  const url = new URL(link);
  url.searchParams.delete("dl");
  url.searchParams.set("raw", "1");
  return url.toString();
}

const rawUrl = toRawUrl(input);
const report = {
  inputHost: new URL(input).host,
  inputHasRlkey: new URL(input).searchParams.has("rlkey"),
  rawUrlKeepsRlkey: new URL(rawUrl).searchParams.has("rlkey"),
};

// 1. Redirect chain, without following automatically.
const hops = [];
let current = rawUrl;
for (let i = 0; i < 8; i++) {
  const response = await fetch(current, { redirect: "manual", headers: { Range: "bytes=0-1" } });
  hops.push({ host: new URL(current).host, status: response.status });
  const next = response.headers.get("location");
  if (response.status >= 300 && response.status < 400 && next) {
    current = new URL(next, current).toString();
    continue;
  }
  break;
}
report.redirectChain = hops;
report.finalHost = new URL(current).host;

// 2. Headers that matter for streaming from the final URL.
const ranged = await fetch(current, { headers: { Range: "bytes=0-1023" } });
report.rangeRequest = {
  status: ranged.status,
  contentType: ranged.headers.get("content-type"),
  contentRange: ranged.headers.get("content-range"),
  acceptRanges: ranged.headers.get("accept-ranges"),
  accessControlAllowOrigin: ranged.headers.get("access-control-allow-origin"),
  cacheControl: ranged.headers.get("cache-control"),
  contentDisposition: ranged.headers.get("content-disposition"),
  xRobotsTag: ranged.headers.get("x-robots-tag"),
};
await ranged.body?.cancel();

// 3. Real playback in a browser page on another origin (like the listening page).
const page = `<!doctype html><audio id="a" preload="metadata" src="${rawUrl.replaceAll('"', "&quot;")}"></audio>
<script>
  window.events = [];
  const a = document.getElementById("a");
  for (const name of ["loadedmetadata","play","playing","timeupdate","seeking","seeked","ended","error","stalled"]) {
    a.addEventListener(name, () => window.events.push({ name, t: a.currentTime, d: a.duration }));
  }
</script>`;
const server = createServer((_, res) => {
  res.writeHead(200, { "content-type": "text/html" });
  res.end(page);
}).listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));

const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
try {
  const tab = await browser.newPage();
  await tab.goto(`http://127.0.0.1:${server.address().port}`);
  await tab
    .waitForFunction(
      () => window.events.some((e) => e.name === "loadedmetadata" || e.name === "error"),
      null,
      { timeout: 30_000 },
    )
    .catch(() => {});
  report.duration = await tab.evaluate(() => document.getElementById("a").duration);
  report.mediaError = await tab.evaluate(() => document.getElementById("a").error?.code ?? null);
  if (Number.isFinite(report.duration)) {
    await tab.evaluate(() => document.getElementById("a").play());
    await tab.waitForTimeout(4_000);
    await tab.evaluate(() => {
      const a = document.getElementById("a");
      a.currentTime = Math.max(0, a.duration - 3);
    });
    await tab
      .waitForFunction(() => window.events.some((e) => e.name === "ended"), null, {
        timeout: 30_000,
      })
      .catch(() => {});
  }
  const events = await tab.evaluate(() => window.events);
  const counts = {};
  for (const { name } of events) counts[name] = (counts[name] ?? 0) + 1;
  report.audioEventCounts = counts;
} finally {
  await browser.close();
  server.close();
}

process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
