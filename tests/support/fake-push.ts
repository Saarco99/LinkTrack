import { randomUUID } from "node:crypto";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { createPushDevice } from "./push-device";

export interface PushRequest {
  path: string;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

/** A push service on this machine: it keeps what it gets, and answers what a test says. */
export async function startFakePush(port = 0) {
  const requests: PushRequest[] = [];
  const answers = new Map<string, { status: number; location?: string }>();
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const path = request.url ?? "";
      requests.push({ path, headers: request.headers, body: Buffer.concat(chunks) });
      const { status, location } = answers.get(path) ?? { status: 201 };
      response.writeHead(status, location ? { Location: location } : {}).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    requests,
    /** A browser at this service, and what it was told. */
    newDevice() {
      const device = createPushDevice();
      const path = `/push/${randomUUID()}`;
      return {
        path,
        subscription: { endpoint: `${origin}${path}`, ...device.keys },
        messages: () =>
          requests
            .filter((request) => request.path === path)
            .map(({ body }) => JSON.parse(device.decrypt(body)) as Record<string, string>),
      };
    },
    answer: (path: string, status: number, location?: string) =>
      answers.set(path, { status, location }),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
export type FakePush = Awaited<ReturnType<typeof startFakePush>>;
