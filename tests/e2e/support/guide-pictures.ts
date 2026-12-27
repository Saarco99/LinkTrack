import { writeFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";

const OUTPUT = "src/components/guide/pictures";
const PAD = 16;
/** WebP quality: the pictures stay readable well under 80 KB each. */
const QUALITY = 0.8;

/**
 * For `test.use`: a screen that changed fails the capture in seconds. Without
 * a limit of its own, each step may wait as long as the whole test.
 */
export const GUIDE_LIMITS = { actionTimeout: 15_000, navigationTimeout: 30_000 };

export interface Shot {
  /** Where the picture starts, when not at the target. */
  from?: Locator;
  /** Where the picture ends, when not at the target or after `height`. */
  to?: Locator;
  /**
   * The most the picture may show from its start, in CSS pixels. It ends higher
   * when this would cut a line of text, a control or a picture.
   */
  height?: number;
  /** Only the target and a small margin, instead of the page's whole column. */
  tight?: boolean;
  /** The margin around a tight picture, in CSS pixels. */
  pad?: number;
  /** A phone page: the picture is the whole width of the screen. */
  phone?: boolean;
}

async function box(locator: Locator) {
  await locator.scrollIntoViewIfNeeded();
  const found = await locator.boundingBox();
  if (!found) throw new Error("the picture's target is not on the screen");
  const scrollY = await locator.page().evaluate(() => window.scrollY);
  return { ...found, y: found.y + scrollY };
}

/** The page's main column with a small margin, in page coordinates. */
async function column(page: Page): Promise<{ x: number; width: number }> {
  const inner = await page
    .locator("main")
    .first()
    .evaluate((main) => {
      const rect = main.getBoundingClientRect();
      const style = getComputedStyle(main);
      const left = Number.parseFloat(style.paddingLeft);
      const right = Number.parseFloat(style.paddingRight);
      return { x: rect.x + left, width: rect.width - left - right };
    });
  return { x: Math.max(0, inner.x - PAD), width: inner.width + 2 * PAD };
}

/**
 * The lowest place at or above `limit` where a picture can end without cutting a
 * paragraph, a control with its label, or a picture that is inside its width.
 * The frame of a card may be cut: it only shows that the page goes on.
 */
async function cleanBottom(
  page: Page,
  clip: { x: number; width: number; top: number; limit: number },
): Promise<number> {
  return page.evaluate(
    ({ x, width, top, limit, pad }) => {
      const boxes: { top: number; bottom: number }[] = [];
      const add = (rects: DOMRect[]) => {
        const seen = rects.filter(
          (rect) =>
            // Text for screen readers only sits in a box of one pixel.
            rect.width >= 2 && rect.height >= 2 && rect.right > x && rect.left < x + width,
        );
        if (seen.length === 0) return;
        boxes.push({
          top: Math.min(...seen.map((rect) => rect.top)) + window.scrollY,
          bottom: Math.max(...seen.map((rect) => rect.bottom)) + window.scrollY,
        });
      };
      const shown = (element: Element) =>
        element.checkVisibility({ opacityProperty: true, visibilityProperty: true });

      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement;
        if (!node.nodeValue?.trim() || !parent || !shown(parent)) continue;
        if (parent.getBoundingClientRect().width < 2) continue;
        const range = document.createRange();
        range.selectNodeContents(parent.closest("p, h1, h2, h3, h4, label") ?? node);
        add([...range.getClientRects()]);
      }
      const whole =
        "input, textarea, select, button, label, img, svg, canvas, [role=img], [role=textbox]";
      for (const element of document.querySelectorAll(whole)) {
        if (!shown(element)) continue;
        const labels =
          element instanceof HTMLInputElement ||
          element instanceof HTMLTextAreaElement ||
          element instanceof HTMLSelectElement
            ? [...(element.labels ?? [])]
            : [];
        add([element, ...labels].map((part) => part.getBoundingClientRect()));
      }

      let bottom = limit;
      for (;;) {
        const cut = boxes.filter((box) => box.top < bottom && box.bottom > bottom);
        if (cut.length === 0) break;
        bottom = Math.min(...cut.map((box) => box.top));
      }
      const above = boxes.filter((box) => box.bottom <= bottom).map((box) => box.bottom);
      if (bottom <= top || above.length === 0) {
        throw new Error("the picture's height does not hold even its first line");
      }
      // A little less, or the frame or shadow of what comes next would show as a line.
      return Math.min(bottom === limit ? limit : Math.floor(bottom) - 4, Math.max(...above) + pad);
    },
    { ...clip, pad: PAD },
  );
}

/**
 * Bars that stay on the screen while it scrolls would lie across a picture that
 * is taller than the screen. Sticky ones go where they are in the page, and
 * fixed ones are hidden, unless the picture is of one, such as a dialog.
 * Returns how to put the fixed ones back: later steps press their buttons.
 */
async function clearBars(page: Page, target: Locator): Promise<() => Promise<void>> {
  await target.evaluate((wanted) => {
    for (const element of document.querySelectorAll<HTMLElement>("body *")) {
      const { position } = getComputedStyle(element);
      if (position === "sticky") {
        element.style.position = "relative";
        element.style.inset = "auto";
      } else if (position === "fixed" && !element.contains(wanted)) {
        element.dataset.guideHidden = "";
        element.style.visibility = "hidden";
      }
    }
  });
  return () =>
    page.evaluate(() => {
      for (const element of document.querySelectorAll<HTMLElement>("[data-guide-hidden]")) {
        element.style.visibility = "";
        delete element.dataset.guideHidden;
      }
    });
}

/** Encodes a PNG as WebP in the browser, so the capture needs no image library. */
async function toWebp(page: Page, png: Buffer): Promise<Buffer> {
  const dataUrl = await page.evaluate(
    async ({ source, quality }) => {
      const image = new Image();
      image.src = source;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext("2d")?.drawImage(image, 0, 0);
      return canvas.toDataURL("image/webp", quality);
    },
    { source: `data:image/png;base64,${png.toString("base64")}`, quality: QUALITY },
  );
  return Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
}

/**
 * The test server runs on localhost. Artists see their own web address, so the
 * pictures show a made-up one in its place.
 */
export async function showFictionalAddress(page: Page): Promise<void> {
  await page.evaluate(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeValue?.includes(location.origin)) {
        node.nodeValue = node.nodeValue.replaceAll(
          location.origin,
          "https://linktrack.example.com",
        );
      }
    }
  });
}

/** Saves one picture of the guide, cut around `target`. */
export async function shotOf(
  page: Page,
  name: string,
  target: Locator,
  options: Shot = {},
): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await showFictionalAddress(page);
  const restoreBars = await clearBars(page, target);
  const targetBox = await box(target);
  const start = options.from ? await box(options.from) : targetBox;
  const pad = options.tight ? (options.pad ?? PAD) : PAD;
  const top = Math.max(0, start.y - pad);
  let bottom = targetBox.y + targetBox.height + pad;
  if (options.to) {
    const end = await box(options.to);
    bottom = end.y + end.height + PAD;
  } else if (options.height) {
    bottom = top + options.height;
  }
  const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight);
  bottom = Math.min(bottom, pageHeight);

  let x: number;
  let width: number;
  if (options.phone) {
    x = 0;
    width = page.viewportSize()?.width ?? 390;
  } else if (options.tight) {
    x = Math.max(0, targetBox.x - pad);
    width = targetBox.width + 2 * pad;
  } else {
    ({ x, width } = await column(page));
  }

  if (!options.to && options.height) {
    bottom = await cleanBottom(page, { x, width, top, limit: bottom });
  }

  // Measuring scrolled the page, and the phone's top bar would stay where it
  // was scrolled to: across the picture.
  await page.evaluate(() => window.scrollTo(0, 0));
  const png = await page.screenshot({
    fullPage: true,
    clip: { x, y: top, width, height: bottom - top },
    animations: "disabled",
    caret: "hide",
  });
  await restoreBars();
  await writeFile(`${OUTPUT}/${name}.webp`, await toWebp(page, png));
}
