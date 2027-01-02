import { describe, expect, it } from "vitest";
import { REDACTED, createLogger, redact, redactString } from "@/lib/logger";

function capture(level: "debug" | "info" | "warn" | "error" = "debug") {
  const lines: Record<string, unknown>[] = [];
  const logger = createLogger({
    level,
    write: (line) => lines.push(JSON.parse(line) as Record<string, unknown>),
    now: () => new Date("2026-12-15T10:00:00.000Z"),
  });
  return { logger, lines };
}

describe("redactString", () => {
  it("redacts listening-page tokens", () => {
    expect(redactString("GET /l/Zx8_k-29aQ/download")).toBe(`GET /l/${REDACTED}/download`);
    expect(redactString("GET /l/~0b1e6f0a-31/audio")).toBe(`GET /l/${REDACTED}/audio`);
    expect(redactString("GET /r/Zx8_k-29aQ failed")).toBe(`GET /r/${REDACTED} failed`);
    expect(redactString("GET /join/Zx8_k-29aQ failed")).toBe(`GET /join/${REDACTED} failed`);
    expect(redactString("GET /c/Zx8_k-29aQ/audio")).toBe(`GET /c/${REDACTED}/audio`);
  });

  it("redacts SoundCloud secret-link tokens", () => {
    expect(redactString("https://soundcloud.com/artist/track/s-AbC123xyz")).toBe(
      `https://soundcloud.com/artist/track/s-${REDACTED}`,
    );
  });

  it("redacts URL query strings", () => {
    expect(
      redactString("fetch https://dl.dropboxusercontent.com/f/a.wav?rlkey=abc&dl=1 failed"),
    ).toBe(`fetch https://dl.dropboxusercontent.com/f/a.wav?${REDACTED} failed`);
  });

  it("redacts credentials inside connection URLs", () => {
    expect(redactString("connect postgres://linktrack:s3cret@postgres:5432/linktrack failed")).toBe(
      `connect postgres://${REDACTED}@postgres:5432/linktrack failed`,
    );
    expect(redactString("smtps://artist%40example.com:app-pass@smtp.example.com:465")).toBe(
      `smtps://${REDACTED}@smtp.example.com:465`,
    );
  });

  it("redacts email addresses and bearer tokens", () => {
    expect(redactString("sent to dj.name+promo@example.com")).toBe("sent to [email]");
    expect(redactString("Authorization: Bearer abc.def-123")).toBe(
      `Authorization: Bearer ${REDACTED}`,
    );
  });

  it("redacts phone numbers as contacts store them, and in a chat link", () => {
    expect(redactString("Failed query: insert params: Mara,+447700900123,null")).toBe(
      "Failed query: insert params: Mara,[phone],null",
    );
    for (const link of ["wa.me/447700900123", "wa.me/+447700900123"]) {
      expect(redactString(`open https://${link}`)).toBe("open https://wa.me/[phone]");
    }
    expect(redactString("params: +44770090012345678")).toBe("params: [phone]");
    expect(redactString("params: %7700900123%")).toBe("params: %[phone]%");
    // Times, sums and encoded text are no phone numbers.
    for (const text of ["2026-12-25T10:00:00+02:00", "took +120 ms", "aGk+1234567890abc="]) {
      expect(redactString(text)).toBe(text);
    }
  });

  it("leaves ordinary text alone", () => {
    expect(redactString("job system.health completed in 12ms")).toBe(
      "job system.health completed in 12ms",
    );
  });
});

describe("redact", () => {
  it("redacts sensitive keys at any depth", () => {
    expect(
      redact({
        account: { smtpPassword: "hunter2", host: "smtp.example.com" },
        headers: { cookie: "session=1", Authorization: "Bearer x" },
        apiKey: "sk-123",
        tokenHash: "abc",
      }),
    ).toEqual({
      account: { smtpPassword: REDACTED, host: "smtp.example.com" },
      headers: { cookie: REDACTED, Authorization: REDACTED },
      apiKey: REDACTED,
      tokenHash: REDACTED,
    });
  });

  it("serializes errors and redacts their messages", () => {
    const result = redact(new Error("no reply from a@example.com")) as Record<string, unknown>;
    expect(result.name).toBe("Error");
    expect(result.message).toBe("no reply from [email]");
    expect(String(result.stack)).not.toContain("a@example.com");
  });

  it("handles circular references", () => {
    const node: Record<string, unknown> = { name: "loop" };
    node.self = node;
    expect(redact(node)).toEqual({ name: "loop", self: "[circular]" });
  });
});

describe("createLogger", () => {
  it("writes one JSON line with level, time, message and context", () => {
    const { logger, lines } = capture();
    logger.info("job done", { job: "system.health", ms: 12 });
    expect(lines).toEqual([
      {
        time: "2026-12-15T10:00:00.000Z",
        level: "info",
        msg: "job done",
        job: "system.health",
        ms: 12,
      },
    ]);
  });

  it("drops entries below the configured level", () => {
    const { logger, lines } = capture("warn");
    logger.debug("hidden");
    logger.info("hidden");
    logger.warn("shown");
    expect(lines.map((line) => line.msg)).toEqual(["shown"]);
  });

  it("redacts the message, the context and child bindings", () => {
    const { logger, lines } = capture();
    logger
      .child({ recipient: "label@example.com" })
      .error("open /l/secretToken123 failed", { password: "x" });
    expect(lines[0]).toMatchObject({
      msg: `open /l/${REDACTED} failed`,
      recipient: "[email]",
      password: REDACTED,
    });
  });
});
