import { describe, expect, it } from "vitest";
import {
  suggestedTimeZone,
  timeZoneChoices,
  timeZoneFromSignUp,
  timeZoneInputSchema,
  timeZoneLabel,
} from "./artist-time-zone";

describe("timeZoneInputSchema", () => {
  it("accepts real zones and stores the server's spelling", () => {
    expect(timeZoneInputSchema.parse({ timeZone: "Europe/Berlin" }).timeZone).toBe("Europe/Berlin");
    expect(timeZoneInputSchema.parse({ timeZone: "US/Eastern" }).timeZone).toBe("America/New_York");
    expect(timeZoneInputSchema.parse({ timeZone: "UTC" }).timeZone).toBe("UTC");
  });

  it.each(["Mars/Olympus", "EST", "+02:00", "Europe/Berlin; drop", "x".repeat(200)])(
    "refuses %s",
    (timeZone) => {
      const parsed = timeZoneInputSchema.safeParse({ timeZone });
      expect(parsed.error?.issues[0]?.message).toBe("invalidChoice");
    },
  );

  it("asks for a zone when there is none", () => {
    expect(timeZoneInputSchema.safeParse({}).error?.issues[0]?.message).toBe("required");
  });
});

describe("timeZoneFromSignUp", () => {
  it("reads the zone among other sign-up fields", () => {
    expect(timeZoneFromSignUp({ name: "Nova", timeZone: "Asia/Tokyo" })).toBe("Asia/Tokyo");
  });

  it.each([undefined, null, "Asia/Tokyo", {}, { timeZone: 9 }, { timeZone: "Nowhere/City" }])(
    "starts without a zone for %j",
    (sent) => {
      expect(timeZoneFromSignUp(sent)).toBeUndefined();
    },
  );
});

describe("suggestedTimeZone", () => {
  it("suggests the device's zone only while none was chosen", () => {
    expect(suggestedTimeZone("UTC", "America/New_York")).toBe("America/New_York");
    expect(suggestedTimeZone("Europe/Berlin", "America/New_York")).toBeNull();
  });

  it("has nothing to suggest for a device on UTC or without a zone", () => {
    expect(suggestedTimeZone("UTC", "UTC")).toBeNull();
    expect(suggestedTimeZone("UTC", null)).toBeNull();
    expect(suggestedTimeZone("UTC", "Nowhere/City")).toBeNull();
  });
});

describe("timeZoneChoices", () => {
  const zones = ["Europe/Berlin", "America/New_York", "America/Argentina/Salta"];

  it("groups cities by area, sorted by the name people look for", () => {
    expect(timeZoneChoices(zones, "UTC")).toEqual({
      plain: [{ value: "UTC", label: "UTC" }],
      areas: [
        {
          label: "America",
          options: [
            { value: "America/New_York", label: "New York" },
            { value: "America/Argentina/Salta", label: "Salta, Argentina" },
          ],
        },
        { label: "Europe", options: [{ value: "Europe/Berlin", label: "Berlin" }] },
      ],
    });
  });

  it("keeps a stored zone the server does not list", () => {
    expect(timeZoneChoices(zones, "Etc/GMT+5").plain).toContainEqual({
      value: "Etc/GMT+5",
      label: "Etc/GMT+5",
    });
    expect(timeZoneChoices(zones, "Europe/Berlin").plain).toHaveLength(1);
  });
});

it("writes a zone without underscores", () => {
  expect(timeZoneLabel("America/New_York")).toBe("America/New York");
});
