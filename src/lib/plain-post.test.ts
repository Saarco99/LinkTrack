import { describe, expect, it } from "vitest";
import { answersPlainPost } from "./plain-post";

const FORM = "multipart/form-data; boundary=----example";

describe("answersPlainPost", () => {
  it("knows a form the browser sent by itself", () => {
    expect(answersPlainPost(new Headers({ "content-type": FORM }))).toBe(true);
  });

  it("leaves out a form sent by the page's scripts", () => {
    const headers = new Headers({ "content-type": FORM, "next-action": "abc123" });
    expect(answersPlainPost(headers)).toBe(false);
  });

  it("leaves out a plain visit", () => {
    expect(answersPlainPost(new Headers())).toBe(false);
  });
});
