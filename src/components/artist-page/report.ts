import type { useTranslations } from "next-intl";
import {
  EMAIL_MAX,
  PAGE_REPORT_REASONS,
  PAGE_REPORT_WORDS_MAX,
  type PageReportErrors,
  type PageReportField,
  type PageReportValues,
} from "@/server/domain/artist-page/reports";
import { pagePath, reportPath } from "@/server/domain/artist-page/view";
import { html, type Child, type Html } from "./html";
import { plainDocument, type PlainPage } from "./plain";

/*
 * "Report this page" (ADR-0010): a plain form that works without JavaScript.
 * After something is missing, the same page comes back with every word.
 */

type Translate = ReturnType<typeof useTranslations<"artistPage.report">>;

export interface ReportForm {
  address: string;
  /** What the page calls itself. */
  name: string;
  values: PageReportValues;
  errors: PageReportErrors;
  /** Too many reports came from this visitor or about this page. Nobody is told which. */
  tooMany: boolean;
}

const CSS =
  "body{place-content:start center;grid-template-columns:minmax(0,30rem)}" +
  "form{display:grid;gap:22px;width:100%;margin-top:10px}" +
  "fieldset{border:0;margin:0;padding:0;min-width:0;display:grid}" +
  "legend,label.of{font-weight:600;padding:0}" +
  ".pick{display:flex;align-items:center;gap:12px;min-height:44px;padding-block:6px;box-sizing:border-box;cursor:pointer}" +
  ".pick input{width:20px;height:20px;margin:0;flex:none;accent-color:#fff}" +
  ".field{display:grid;gap:6px;min-width:0}" +
  "textarea,input[type=email]{width:100%;box-sizing:border-box;font:inherit;color:#fff;background:#18161b;border:1px solid #8a8690;border-radius:10px;padding:11px 13px}" +
  "textarea{min-height:120px;resize:vertical}" +
  "[aria-invalid=true]{border-color:#ff8d8d}" +
  "small{font-size:14px;color:#c6c3ca}" +
  ".wrong{color:#ffa3a3;opacity:1;font-size:15px}" +
  ".end{display:flex;flex-wrap:wrap;align-items:center;gap:10px 22px}" +
  ".back{color:#fff;text-underline-offset:3px;padding-block:10px}";

export function reportDocument(page: PlainPage, t: Translate, form: ReportForm): string {
  const { address, name, values, errors, tooMany } = form;
  const firstWrong = (["reason", "words", "email"] as const).find((field) => errors[field]);
  const wrong = (field: PageReportField): Child => {
    const error = errors[field];
    return error ? html`<p class="wrong" id="${field}-wrong">${t(`errors.${error}`)}</p>` : null;
  };
  /** What a screen reader says with a field, and where the keyboard starts after something was missing. */
  const state = (field: PageReportField, hint: string): Html =>
    html`aria-describedby="${hint}${errors[field] ? ` ${field}-wrong` : ""}"${
      errors[field] ? html` aria-invalid="true"` : null
    }${firstWrong === field ? html` autofocus` : null}`;
  const body = html`<h1>${page.title}</h1>
    <p>${t("about", { name, address })}</p>
    <form method="post" action="${reportPath(address)}" novalidate>
      ${
        tooMany || firstWrong
          ? html`<p class="wrong" role="alert">
              ${t(tooMany ? "errors.tooMany" : "errors.check")}
            </p>`
          : null
      }
      <fieldset>
        <legend>${t("reason")}</legend>
        ${PAGE_REPORT_REASONS.map(
          (reason, index) =>
            html`<label class="pick"
              ><input
                type="radio"
                name="reason"
                value="${reason}"
                ${values.reason === reason ? html`checked` : null}
                ${
                  errors.reason
                    ? html`aria-describedby="reason-wrong"${index === 0 ? html` autofocus` : null}`
                    : null
                }
              />${t(`reasons.${reason}`)}</label
            >`,
        )}
        ${wrong("reason")}
      </fieldset>
      <div class="field">
        <label class="of" for="words">${t("words")}</label>
        <small id="words-hint">${t("wordsHint")}</small>
        <textarea
          id="words"
          name="words"
          rows="5"
          maxlength="${PAGE_REPORT_WORDS_MAX}"
          ${state("words", "words-hint")}
        >
${values.words}</textarea>
        ${wrong("words")}
      </div>
      <div class="field">
        <label class="of" for="email">${t("email")}</label>
        <small id="email-hint">${t("emailHint")}</small>
        <input
          type="email"
          id="email"
          name="email"
          value="${values.email}"
          maxlength="${EMAIL_MAX}"
          autocomplete="email"
          dir="ltr"
          ${state("email", "email-hint")}
        />
        ${wrong("email")}
      </div>
      <p>${t("private")}</p>
      <div class="end">
        <button class="go">${t("send")}</button>
        <a class="back" href="${pagePath(address)}">${t("back")}</a>
      </div>
    </form>`;
  return plainDocument(page, body, CSS);
}

export function reportSentDocument(page: PlainPage, t: Translate, address: string): string {
  return plainDocument(
    page,
    html`<h1>${page.title}</h1>
      <p>${t("sent.body")}</p>
      <a class="go" href="${pagePath(address)}">${t("back")}</a>`,
  );
}
