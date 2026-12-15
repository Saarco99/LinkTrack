import { ImapFlow } from "imapflow";
import type { MailServerSettings } from "@/server/domain/email-account";
import { connectionFailureOf, type ConnectionCheck } from "./mail-failures";

export interface ImapTimeouts {
  /** Milliseconds for DNS, TCP and TLS together. */
  connectionTimeout: number;
  /** Milliseconds to wait for the server's greeting. */
  greetingTimeout: number;
  /** Milliseconds of silence before the connection is given up. */
  socketTimeout: number;
}

// The connection test runs while the artist waits for an answer.
const CHECK_TIMEOUTS: ImapTimeouts = {
  connectionTimeout: 8_000,
  greetingTimeout: 8_000,
  socketTimeout: 8_000,
};

/**
 * Logs in to the IMAP server and logs out again, reading nothing. Reply
 * detection (a later step) uses the same settings.
 */
export async function checkImapConnection(
  server: MailServerSettings,
  timeouts: ImapTimeouts = CHECK_TIMEOUTS,
): Promise<ConnectionCheck> {
  const client = new ImapFlow({
    host: server.host,
    port: server.port,
    secure: server.security === "tls",
    // Undefined would fall back to cleartext when the server offers no
    // STARTTLS; "starttls" must mean the password never travels unencrypted.
    doSTARTTLS: server.security === "tls" ? undefined : server.security === "starttls",
    tls: { minVersion: "TLSv1.2" },
    auth: { user: server.username, pass: server.password },
    verifyOnly: true,
    disableAutoIdle: true,
    // ImapFlow's default logger writes protocol details, mailbox names included.
    logger: false,
    emitLogs: false,
    ...timeouts,
  });
  // Failures also reject connect(); an `error` event with no listener would
  // crash the process instead.
  client.on("error", () => undefined);
  try {
    await client.connect();
    return "ok";
  } catch (error) {
    client.close();
    return connectionFailureOf(error);
  }
}
