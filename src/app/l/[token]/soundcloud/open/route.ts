import { getTranslations } from "next-intl/server";
import { env } from "@/lib/env";
import {
  soundCloudOpenFormSchema,
  soundCloudOpenSchema,
  type SoundCloudOpenRequest,
} from "@/server/domain/listening/soundcloud";
import { openSoundCloud } from "@/server/services/listening";

/** A session id and a flag; anything bigger is not from our page. */
const MAX_BODY_BYTES = 1024;
const NO_STORE = { "Cache-Control": "no-store" };

/** One answer for every closed link and every bad request, so nothing can be probed. */
function unavailable(): Response {
  return new Response(null, { status: 404, headers: NO_STORE });
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/**
 * Without JavaScript the button posts a plain form. A redirect to SoundCloud
 * would be blocked by the page's `form-action 'self'`, so the answer is a
 * bare page with the link to press; the press is not counted (ADR-0002:
 * recipients without JavaScript are not counted).
 */
async function linkPage(url: string): Promise<Response> {
  const t = await getTranslations("listen.soundcloud");
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer"><title>${escapeHtml(t("metaTitle"))}</title></head>
<body><main><p>${escapeHtml(t("noScriptDescription"))}</p><p><a href="${escapeHtml(url)}" rel="noreferrer">${escapeHtml(t("continue"))}</a></p></main></body></html>`;
  return new Response(html, {
    headers: { ...NO_STORE, "Content-Type": "text/html; charset=utf-8" },
  });
}

/**
 * The press on `{{soundcloud_link}}` (ADR-0002, note of 2026-12-17). The
 * hand-off page posts here; the answer is the only place the SoundCloud URL
 * appears, so a scanner that only fetches the page never sees it.
 */
export async function POST(request: Request, context: RouteContext<"/l/[token]/soundcloud/open">) {
  const { token } = await context.params;
  const origin = request.headers.get("origin");
  // Browsers send Origin with these POSTs; another site's page has no business here.
  if (origin !== null && origin !== new URL(env().APP_URL).origin) return unavailable();
  const length = Number(request.headers.get("content-length"));
  if (!Number.isInteger(length) || length <= 0 || length > MAX_BODY_BYTES) return unavailable();
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return unavailable();

  const isForm = request.headers
    .get("content-type")
    ?.toLowerCase()
    .startsWith("application/x-www-form-urlencoded");
  let parsed: SoundCloudOpenRequest | null;
  if (isForm) {
    const form = soundCloudOpenFormSchema.safeParse(Object.fromEntries(new URLSearchParams(text)));
    if (!form.success) return unavailable();
    parsed = null;
  } else {
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return unavailable();
    }
    const json = soundCloudOpenSchema.safeParse(body);
    if (!json.success) return unavailable();
    parsed = json.data;
  }

  const result = await openSoundCloud({ token, request: parsed, headers: request.headers });
  if (!result.ok) return unavailable();
  if (isForm) return linkPage(result.url);
  return Response.json({ url: result.url }, { headers: NO_STORE });
}
