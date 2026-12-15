import { createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { MailServerSettings } from "@/server/domain/email-account";
import { checkImapConnection, type ImapTimeouts } from "./email-imap";

const servers: Server[] = [];
const sockets: Socket[] = [];
const logins: string[] = [];

afterEach(async () => {
  logins.length = 0;
  for (const socket of sockets.splice(0)) socket.destroy();
  await Promise.all(
    servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))),
  );
});

/** Just enough IMAP for a login check, with a scriptable greeting and login answer. */
async function fakeImapServer(options: { greeting?: string; loginOk?: boolean } = {}) {
  const server = createServer((socket) => {
    sockets.push(socket);
    let buffer = "";
    socket.write(`${options.greeting ?? "* OK IMAP4rev1 fake server ready"}\r\n`);
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      let end: number;
      while ((end = buffer.indexOf("\r\n")) !== -1) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const [tag, command = ""] = line.split(" ");
        switch (command.toUpperCase()) {
          case "CAPABILITY":
            socket.write(`* CAPABILITY IMAP4rev1\r\n${tag} OK done\r\n`);
            break;
          case "LOGIN":
            logins.push(line);
            socket.write(
              options.loginOk === false
                ? `${tag} NO [AUTHENTICATIONFAILED] Invalid credentials\r\n`
                : `${tag} OK [CAPABILITY IMAP4rev1] Logged in\r\n`,
            );
            break;
          case "LOGOUT":
            socket.end(`* BYE logging out\r\n${tag} OK done\r\n`);
            break;
          default:
            socket.write(`${tag} OK done\r\n`);
        }
      }
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}

const quick: ImapTimeouts = {
  connectionTimeout: 1_000,
  greetingTimeout: 1_000,
  socketTimeout: 1_000,
};

function settings(port: number, security: MailServerSettings["security"] = "none") {
  return { host: "127.0.0.1", port, security, username: "nova@example.com", password: "secret" };
}

describe("checkImapConnection", () => {
  it("logs in and out", async () => {
    expect(await checkImapConnection(settings(await fakeImapServer()), quick)).toBe("ok");
    expect(logins).toHaveLength(1);
  });

  it("reports a refused login", async () => {
    const port = await fakeImapServer({ loginOk: false });
    expect(await checkImapConnection(settings(port), quick)).toBe("auth_failed");
  });

  it("never sends the password in clear text when STARTTLS was asked for", async () => {
    const port = await fakeImapServer();
    expect(await checkImapConnection(settings(port, "starttls"), quick)).toBe("tls_error");
    expect(logins).toEqual([]);
  });

  it("reports TLS spoken to a server that does not speak it", async () => {
    const port = await fakeImapServer();
    expect(await checkImapConnection(settings(port, "tls"), quick)).toBe("tls_error");
  });

  it("reports a closed port and a server that is not IMAP", async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const { port } = closed.address() as AddressInfo;
    await new Promise((resolve) => closed.close(resolve));
    expect(await checkImapConnection(settings(port), quick)).toBe("unreachable");

    // ImapFlow keeps waiting for an IMAP greeting until its timeout.
    const smtp = await fakeImapServer({ greeting: "220 smtp.example.com ESMTP" });
    expect(await checkImapConnection(settings(smtp), quick)).toBe("timeout");
  });
});
