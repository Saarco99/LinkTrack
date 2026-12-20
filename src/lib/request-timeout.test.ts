import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { allowSlowUploads } from "./request-timeout";

let server: Server | undefined;
let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
  server?.closeAllConnections();
  server?.close();
});

/** The status of an upload that takes longer than the server's own limit. */
async function slowUpload(): Promise<number | "cut"> {
  const started = createServer(
    { requestTimeout: 200, headersTimeout: 100, connectionsCheckingInterval: 50 },
    (incoming, response) => {
      incoming.on("error", () => undefined);
      incoming.on("end", () => response.writeHead(201).end());
      incoming.resume();
    },
  );
  server = started;
  await new Promise<void>((resolve) => started.listen(0, "127.0.0.1", resolve));
  const { port } = started.address() as AddressInfo;
  return new Promise((resolve) => {
    const upload = request({ port, host: "127.0.0.1", method: "PUT" }, (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    });
    upload.on("error", () => resolve("cut"));
    upload.write("RIFF");
    setTimeout(() => upload.end("WAVE"), 700);
  });
}

describe("allowSlowUploads", () => {
  it("lets an upload finish that Node would cut off", async () => {
    expect(await slowUpload()).not.toBe(201);
    stop = allowSlowUploads(5000);
    expect(await slowUpload()).toBe(201);
  });
});
