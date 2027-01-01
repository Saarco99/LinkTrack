import { clientIpFrom } from "@/lib/client-ip";
import { readBody } from "@/lib/read-body";
import { readPageReport, typedIn } from "@/server/domain/artist-page/reports";
import {
  findReportablePage,
  reportPage,
  type ReportablePage,
} from "@/server/services/artist-page-reports";
import { missingPage, reportFormPage, reportSentPage, toReport } from "../../respond";

type Context = RouteContext<"/artist-page/[address]/report">;

/** A thousand letters of any writing, as a form sends them, and some room. */
const BODY_MAX_BYTES = 32 * 1024;

/** The page, or the answer when there is none at this address. */
async function open(
  context: Context,
): Promise<{ address: string; page: Extract<ReportablePage, { kind: "page" }> } | Response> {
  const { address } = await context.params;
  const name = address.toLowerCase();
  const page = await findReportablePage(name);
  if (!page) return missingPage();
  if (page.kind === "moved") return toReport(page.address);
  return name === address ? { address, page } : toReport(name);
}

/** "Report this page": the form, and the thanks after it was sent. */
export async function GET(request: Request, context: Context) {
  const opened = await open(context);
  if (opened instanceof Response) return opened;
  const { address, page } = opened;
  if (new URL(request.url).searchParams.has("sent")) return reportSentPage(address);
  return reportFormPage({ address, name: page.name });
}

export async function POST(request: Request, context: Context) {
  const opened = await open(context);
  if (opened instanceof Response) return opened;
  const { address, page } = opened;
  // No other site sends reports with the browsers of its visitors.
  const from = request.headers.get("sec-fetch-site");
  const body =
    from === null || from === "same-origin" ? await readBody(request, BODY_MAX_BYTES) : null;
  if (body === null) return toReport(address);

  const sent = new URLSearchParams(body);
  const form = { address, name: page.name, values: typedIn(sent) };
  const read = readPageReport(sent);
  if (!read.ok) return reportFormPage({ ...form, errors: read.errors });
  const visitor = clientIpFrom(request.headers) ?? "unknown";
  const answer = await reportPage(page.workspaceId, read.report, visitor);
  if (answer === "gone") return missingPage();
  return answer === "ok" ? toReport(address, "?sent") : reportFormPage({ ...form, tooMany: true });
}
