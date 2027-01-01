import { expect, it } from "vitest";
import { pushPlaceOf } from "./push-service";

it("knows the services of the browsers", () => {
  const services = Object.entries({
    "https://fcm.googleapis.com/fcm/send/abc:def": "google",
    "https://fcm.googleapis.com:443/wp/abc": "google",
    "https://web.push.apple.com/QGuQyavXutnMH": "apple",
    "https://updates.push.services.mozilla.com/wpush/v2/gAAAA": "mozilla",
    "https://wns2-par02p.notify.windows.com/w/?token=BQYAAAB": "microsoft",
    "HTTPS://WEB.PUSH.APPLE.COM/abc": "apple",
  });
  for (const [endpoint, service] of services) {
    expect(pushPlaceOf(endpoint)?.service, endpoint).toBe(service);
  }
});

it("refuses every other address", () => {
  const refused = [
    "",
    "not an address",
    "/relative",
    "http://fcm.googleapis.com/fcm/send/abc",
    "https://fcm.googleapis.com:8443/fcm/send/abc",
    "https://user@fcm.googleapis.com/abc",
    "https://user:secret@web.push.apple.com/abc",
    "https://fcm.googleapis.com@example.com/abc",
    "https://example.com/#.push.apple.com",
    "https://example.com?.push.apple.com",
    "https://example.com\\.push.apple.com/abc",
    "https://sub.fcm.googleapis.com/abc",
    "https://fcm.googleapis.com.example.com/abc",
    "https://fcm.googleapis.com./abc",
    "https://evilpush.apple.com/abc",
    "https://push.apple.com/abc",
    "https://evil-notify.windows.com/abc",
    "https://notify.windows.com/abc",
    "https://web.push.apple.com.example.com/abc",
    "https://localhost/abc",
    "https://127.0.0.1/abc",
    "https://[::1]/abc",
    "https://169.254.169.254/latest/meta-data",
    "https://postgres:5432/",
    "ftp://fcm.googleapis.com/abc",
    "file:///etc/passwd",
    "http://localhost:3804/push/abc",
    `https://web.push.apple.com/${"a".repeat(2048)}`,
  ];
  for (const endpoint of refused) expect(pushPlaceOf(endpoint), endpoint).toBeNull();
});

it("takes a stand-in on this machine only for the tests", () => {
  const options = { testService: true };
  expect(pushPlaceOf("http://localhost:3804/push/abc", options)?.service).toBe("test");
  expect(pushPlaceOf("http://127.0.0.1:3804/push/abc", options)?.service).toBe("test");
  for (const endpoint of [
    "http://example.com/abc",
    "http://localhost.example.com/abc",
    "http://user@localhost/abc",
    "http://169.254.169.254/abc",
    "http://fcm.googleapis.com/abc",
  ]) {
    expect(pushPlaceOf(endpoint, options), endpoint).toBeNull();
  }
  expect(pushPlaceOf("https://web.push.apple.com/abc", options)?.service).toBe("apple");
});
