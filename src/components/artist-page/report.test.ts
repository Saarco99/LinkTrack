import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import messages from "@/i18n/messages/en.json";
import { PAGE_REPORT_REASONS } from "@/server/domain/artist-page/reports";
import { reportDocument, reportSentDocument, type ReportForm } from "./report";

const t = createTranslator({ locale: "en", messages, namespace: "artistPage.report" });
const page = { title: "Report this page", locale: "en", dir: "ltr", nonce: "abc123" } as const;
const write = (form: Partial<ReportForm> = {}) =>
  reportDocument(page, t, {
    address: "nova",
    name: "Nova Lights",
    values: { reason: "", words: "", email: "" },
    errors: {},
    tooMany: false,
    ...form,
  });

describe("the form of a report", () => {
  it("is sent without a script, and is for no search engine", () => {
    const html = write();
    expect(html).toContain('<form method="post" action="/@nova/report"');
    expect(html).toContain('name="robots" content="noindex"');
    expect(html).not.toContain("<script");
    for (const reason of PAGE_REPORT_REASONS) expect(html).toContain(`value="${reason}"`);
    expect(html).not.toMatch(/role="alert"|aria-invalid="|autofocus|checked/);
  });

  it("comes back with every word, as text, and starts at the first mistake", () => {
    const evil = `</textarea><img src=x onerror="alert('1')">`;
    const html = write({
      name: evil,
      values: { reason: "illegal", words: evil, email: `"><b>` },
      errors: { words: "tooLong", email: "badEmail" },
    });
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;/textarea&gt;&lt;img");
    expect(html).toMatch(/value="illegal"\s+checked/);
    expect(html).toContain("Use 1,000 characters or fewer.");
    expect(html.match(/autofocus/g)).toHaveLength(1);
    expect(html).toMatch(
      /aria-describedby="words-hint words-wrong"\s+aria-invalid="true"\s+autofocus/,
    );
  });

  it("says that it is not sent when there were too many", () => {
    expect(write({ tooMany: true })).toContain("Yours is not sent yet: try again tomorrow.");
  });

  it("thanks, and leads back to the page", () => {
    expect(reportSentDocument({ ...page, title: "Thank you" }, t, "nova")).toContain(
      'href="/@nova"',
    );
  });
});
