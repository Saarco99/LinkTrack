// GreenMail (docker-compose.dev.yml, profile "imap", and a CI service) is the
// IMAP test server for reply detection: Mailpit speaks no IMAP
// (PROJECT_CONTEXT §3.3). It runs with authentication off, so every test
// uses its own address and gets its own empty mailbox.
import { createTransport } from "nodemailer";

export const GREENMAIL_HOST = process.env.GREENMAIL_HOST ?? "localhost";
export const GREENMAIL_SMTP_PORT = Number(process.env.GREENMAIL_SMTP_PORT ?? 3025);
export const GREENMAIL_IMAP_PORT = Number(process.env.GREENMAIL_IMAP_PORT ?? 3143);

/** Delivers one email into a GreenMail mailbox, as a recipient's reply would arrive. */
export async function deliverToGreenMail(mail: {
  from: string;
  to: string;
  subject: string;
  text: string;
  messageId: string;
  inReplyTo?: string;
  references?: string;
  headers?: Record<string, string>;
}): Promise<void> {
  const transport = createTransport({
    host: GREENMAIL_HOST,
    port: GREENMAIL_SMTP_PORT,
    secure: false,
    // The plain port offers STARTTLS with a self-signed certificate.
    ignoreTLS: true,
  });
  try {
    await transport.sendMail(mail);
  } finally {
    transport.close();
  }
}

/**
 * Delivers a ready-made email, as a mail server's bounce report would
 * arrive: the source goes in as it is, headers and MIME parts included.
 */
export async function deliverRawToGreenMail(to: string, raw: string): Promise<void> {
  const transport = createTransport({
    host: GREENMAIL_HOST,
    port: GREENMAIL_SMTP_PORT,
    secure: false,
    ignoreTLS: true,
  });
  try {
    // Bounce reports have an empty envelope sender (RFC 3464 §2).
    await transport.sendMail({ envelope: { from: "", to: [to] }, raw });
  } finally {
    transport.close();
  }
}
