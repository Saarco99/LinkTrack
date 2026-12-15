// Spike: does a SoundCloud track (public or secret link) embed in the HTML5
// widget, and which events does it fire? Re-run whenever SoundCloud changes.
//
//   SC_TRACK_URL='https://soundcloud.com/artist/track/s-XXXX' node scripts/spikes/soundcloud-widget.mjs
//
// The URL is read from the environment and every secret token is redacted in
// the output, so the result can be pasted into docs/PROJECT_CONTEXT.md.
import { createServer } from "node:http";
import { chromium } from "@playwright/test";

const trackUrl = process.env.SC_TRACK_URL;
if (!trackUrl) {
  process.stderr.write("Set SC_TRACK_URL to a SoundCloud track URL.\n");
  process.exit(2);
}

const redact = (text) =>
  String(text)
    .replace(/\/s-[A-Za-z0-9]+/g, "/s-[redacted]")
    .replace(/(secret_token(?:%3D|=))[A-Za-z0-9-]+/gi, "$1[redacted]");

const report = { input: redact(trackUrl) };

// 1. oEmbed
const oembedResponse = await fetch(
  `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(trackUrl)}`,
);
report.oembedStatus = oembedResponse.status;
let widgetSrc = null;
if (oembedResponse.ok) {
  const body = await oembedResponse.json();
  widgetSrc = /src="([^"]+)"/.exec(body.html ?? "")?.[1]?.replaceAll("&amp;", "&") ?? null;
  report.oembedWidgetSrc = widgetSrc && redact(widgetSrc);
  report.oembedWidgetUrlParam = widgetSrc && redact(new URL(widgetSrc).searchParams.get("url"));
}
// Fall back to the documented pattern when oEmbed refuses the URL.
widgetSrc ??= `https://w.soundcloud.com/player/?url=${encodeURIComponent(trackUrl)}`;
report.widgetSrcUsed = redact(widgetSrc);

// 2. Embed it on a local page, press play like a person would, seek near the end.
const page = `<!doctype html><html><body>
<iframe id="sc" width="100%" height="166" allow="autoplay" src="${widgetSrc.replaceAll('"', "&quot;")}"></iframe>
<script src="https://w.soundcloud.com/player/api.js"></script>
<script>
  window.events = [];
  const widget = SC.Widget(document.getElementById("sc"));
  const E = SC.Widget.Events;
  for (const name of ["READY","PLAY","PAUSE","PLAY_PROGRESS","LOAD_PROGRESS","SEEK","FINISH","ERROR"]) {
    widget.bind(E[name], (e) => window.events.push({ name, t: Date.now(), e: e ?? null }));
  }
  window.widget = widget;
</script></body></html>`;
const server = createServer((_, res) => {
  res.writeHead(200, { "content-type": "text/html" });
  res.end(page);
}).listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ channel: process.env.SPIKE_BROWSER_CHANNEL || undefined });
try {
  const tab = await browser.newPage();
  await tab.goto(origin);
  await tab
    .waitForFunction(() => window.events.some((e) => e.name === "READY"), null, { timeout: 20_000 })
    .catch(() => {});
  report.ready = await tab.evaluate(() => window.events.some((e) => e.name === "READY"));
  report.duration = await tab.evaluate(() => new Promise((r) => window.widget.getDuration(r)));

  // A real click inside the iframe, as a recipient would do it.
  const frame = tab.frameLocator("#sc");
  await frame
    .locator("button.playButton")
    .first()
    .click({ timeout: 15_000 })
    .catch((e) => {
      report.clickError = e.message.split("\n")[0];
    });
  await tab.waitForTimeout(10_000);
  if (report.duration > 10_000) {
    await tab.evaluate((ms) => window.widget.seekTo(ms), report.duration - 4_000);
  }
  await tab
    .waitForFunction(() => window.events.some((e) => e.name === "FINISH"), null, {
      timeout: 20_000,
    })
    .catch(() => {});

  const events = await tab.evaluate(() => window.events);
  const counts = {};
  for (const { name } of events) counts[name] = (counts[name] ?? 0) + 1;
  report.eventCounts = counts;
  const progress = events.filter((e) => e.name === "PLAY_PROGRESS");
  report.playProgressPayloadKeys = progress[0] ? Object.keys(progress[0].e).sort() : [];
  report.maxRelativePosition = Math.max(0, ...progress.map((e) => e.e?.relativePosition ?? 0));
  const times = progress.map((e) => e.t);
  report.medianPlayProgressIntervalMs =
    times.length > 2
      ? times
          .slice(1)
          .map((t, i) => t - times[i])
          .sort((a, b) => a - b)[Math.floor((times.length - 1) / 2)]
      : null;
  report.errorEvents = events.filter((e) => e.name === "ERROR").length;
} finally {
  await browser.close();
  server.close();
}

process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
