import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepFields, rememberForm } from "./sent-form";

/** Enough of a form: what counts is who gets the event and whether it goes on. */
class FakeForm extends EventTarget {
  reset() {
    return this.dispatchEvent(new Event("reset", { cancelable: true }));
  }
}

/** As in a browser: `window.event` is the submit while React starts the action. */
function press(form: FakeForm): FormData {
  const data = new FormData();
  const onSubmit = (event: Event) => {
    vi.stubGlobal("window", { event });
    rememberForm(data);
  };
  form.addEventListener("submit", onSubmit, { once: true });
  form.dispatchEvent(new Event("submit", { cancelable: true }));
  return data;
}

describe("keepFields", () => {
  beforeEach(() => void vi.stubGlobal("HTMLFormElement", FakeForm));
  afterEach(() => vi.unstubAllGlobals());

  it("refuses the one reset that follows a press that failed", () => {
    const form = new FakeForm();
    keepFields(press(form));
    expect(form.reset()).toBe(false);
    expect(form.reset()).toBe(true);
  });

  it("lets the next press empty the form, when no reset came in between", () => {
    const form = new FakeForm();
    keepFields(press(form));
    press(form);
    expect(form.reset()).toBe(true);
  });

  it("does nothing for data that came from no form", () => {
    const data = new FormData();
    vi.stubGlobal("window", {});
    rememberForm(data);
    expect(() => keepFields(data)).not.toThrow();
  });
});
