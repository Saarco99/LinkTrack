import { describe, expect, it } from "vitest";
import { homeScreenWay, phoneOf, type HomeScreenEnv } from "./home-screen";

const UA = {
  iphoneSafari:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
  iphoneChrome:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
  oldIphoneFirefox:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 16_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/110.0 Mobile/15E148 Safari/605.1.15",
  iphoneInstagram:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 360.0.0.30.109",
  ipadDesktopMode:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15",
  androidChrome:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  desktopFirefox:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
};

function env(userAgent: string, overrides: Partial<HomeScreenEnv> = {}): HomeScreenEnv {
  return { userAgent, maxTouchPoints: 0, standalone: false, hasPrompt: false, ...overrides };
}

describe("homeScreenWay", () => {
  it("offers the Share menu steps in iPhone Safari", () => {
    expect(homeScreenWay(env(UA.iphoneSafari, { maxTouchPoints: 5 }))).toBe("iosSafari");
  });

  it("offers the Share menu steps in other iPhone browsers from iOS 16.4", () => {
    expect(homeScreenWay(env(UA.iphoneChrome, { maxTouchPoints: 5 }))).toBe("iosOther");
  });

  it("offers nothing in other iPhone browsers before iOS 16.4", () => {
    expect(homeScreenWay(env(UA.oldIphoneFirefox, { maxTouchPoints: 5 }))).toBe("none");
  });

  it("offers nothing inside an app's own web view", () => {
    expect(homeScreenWay(env(UA.iphoneInstagram, { maxTouchPoints: 5 }))).toBe("none");
  });

  it("treats an iPad asking for the desktop site as iOS", () => {
    expect(homeScreenWay(env(UA.ipadDesktopMode, { maxTouchPoints: 5 }))).toBe("iosSafari");
    expect(homeScreenWay(env(UA.ipadDesktopMode))).toBe("none");
  });

  it("offers one-tap install once Android Chrome hands over its prompt", () => {
    expect(homeScreenWay(env(UA.androidChrome, { hasPrompt: true }))).toBe("prompt");
    expect(homeScreenWay(env(UA.androidChrome))).toBe("none");
  });

  it("offers nothing on a desktop browser that cannot install", () => {
    expect(homeScreenWay(env(UA.desktopFirefox))).toBe("none");
  });

  it("offers nothing when already opened from the home screen", () => {
    expect(homeScreenWay(env(UA.iphoneSafari, { standalone: true, maxTouchPoints: 5 }))).toBe(
      "installed",
    );
    expect(homeScreenWay(env(UA.androidChrome, { standalone: true, hasPrompt: true }))).toBe(
      "installed",
    );
  });
});

describe("phoneOf", () => {
  it("knows iPhones, iPads that call themselves a Mac, and Android", () => {
    expect(phoneOf(env(UA.iphoneSafari, { maxTouchPoints: 5 }))).toBe("ios");
    expect(phoneOf(env(UA.ipadDesktopMode, { maxTouchPoints: 5 }))).toBe("ios");
    expect(phoneOf(env(UA.androidChrome, { maxTouchPoints: 5 }))).toBe("android");
  });

  it("takes a computer for a computer, also one with a touch screen", () => {
    expect(phoneOf(env(UA.ipadDesktopMode))).toBeNull();
    expect(phoneOf(env(UA.desktopFirefox, { maxTouchPoints: 10 }))).toBeNull();
  });
});
