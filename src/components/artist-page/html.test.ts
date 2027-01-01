import { describe, expect, it } from "vitest";
import { cssUrl, html, raw } from "./html";

const text = (value: unknown) => String(value);

describe("html", () => {
  it("makes text of everything that was typed", () => {
    const name = `<script>alert("1")</script> & 'Co'`;
    expect(text(html`<b title="${name}">${name}</b>`)).toBe(
      '<b title="&lt;script&gt;alert(&quot;1&quot;)&lt;/script&gt; &amp; &#39;Co&#39;">&lt;script&gt;alert(&quot;1&quot;)&lt;/script&gt; &amp; &#39;Co&#39;</b>',
    );
  });

  it("keeps the parts that are html already, also in a list", () => {
    const rows = ["a", "<"].map((row) => html`<li>${row}</li>`);
    expect(text(html`<b>${rows}</b>`)).toBe("<b><li>a</li><li>&lt;</li></b>");
    expect(text(html`<p>${raw("<br>")}</p>`)).toBe("<p><br></p>");
  });

  it("writes nothing for nothing, and a zero for a zero", () => {
    expect(text(html`[${null}${undefined}${false}${""}${0}]`)).toBe("[0]");
  });
});

describe("cssUrl", () => {
  it("cannot be left from inside the address", () => {
    expect(cssUrl("/@nova/picture/1?v=a_-b")).toBe('url("/@nova/picture/1?v=a_-b")');
    expect(cssUrl(`/a")}</style><script>\\`)).toBe('url("/a%22%29%7D%3C/style%3E%3Cscript%3E%5C")');
    expect(cssUrl("/a\nb")).toBe('url("/a%0Ab")');
  });
});
