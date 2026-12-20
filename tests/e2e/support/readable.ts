import type { Page } from "@playwright/test";

/**
 * Every visible text on the page whose contrast is below WCAG AA for small
 * text (4.5), as the browser really paints it: the colours of all the elements
 * behind it, laid over each other. Switched-off controls are exempt.
 */
export async function unreadableText(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("no canvas");
    const layers = (colors: string[]) => {
      context.clearRect(0, 0, 1, 1);
      for (const color of colors) {
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
      }
      return context.getImageData(0, 0, 1, 1).data;
    };
    const luminance = (rgb: Uint8ClampedArray) => {
      const [red = 0, green = 0, blue = 0] = [...rgb].slice(0, 3).map((channel) => {
        const value = channel / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    };
    const failures: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.trim();
      const element = node.parentElement;
      if (!text || !element || !element.checkVisibility()) continue;
      if (element.closest("script, style, option, :disabled, .sr-only")) continue;
      const behind: string[] = [];
      for (let at: Element | null = element; at; at = at.parentElement) {
        behind.unshift(getComputedStyle(at).backgroundColor);
      }
      const base = luminance(layers(behind));
      const top = luminance(layers([...behind, getComputedStyle(element).color]));
      const ratio = (Math.max(base, top) + 0.05) / (Math.min(base, top) + 0.05);
      if (ratio < 4.5) failures.push(`${ratio.toFixed(2)} "${text.slice(0, 40)}"`);
    }
    return failures;
  });
}
