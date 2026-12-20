import { createHmac, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { z } from "zod";
import { E2E_FAKE_POLAR_PORT, E2E_FAKE_POLAR_URL, E2E_MAIL_BASE_URL } from "../config";

// Stands in for polar.sh: the same addresses and answers, for what LinkTrack
// uses. It runs inside the spec, so a test sees and changes what it holds.

const SECRET = `whsec_${Buffer.from("e2e-only-webhook-secret").toString("base64")}`;

interface Subscription {
  id: string;
  product_id: string;
  status: string;
  current_period_end: string;
  cancel_at_period_end: boolean;
}

const checkoutSchema = z.object({
  products: z.array(z.string()).length(1),
  external_customer_id: z.string(),
  success_url: z.string(),
});
const portalSchema = z.object({ external_customer_id: z.string(), return_url: z.string() });
const productSchema = z.looseObject({
  name: z.string(),
  recurring_interval: z.enum(["month", "year"]),
  prices: z.array(z.object({ price_amount: z.number(), price_currency: z.string() })),
});

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString();
  return text ? JSON.parse(text) : null;
}

export async function startFakePolar() {
  const products = new Map<string, z.infer<typeof productSchema>>();
  const checkouts = new Map<string, z.infer<typeof checkoutSchema>>();
  const subscriptions = new Map<string, Subscription>();

  async function answer(request: IncomingMessage, response: ServerResponse) {
    const { pathname } = new URL(request.url ?? "/", E2E_FAKE_POLAR_URL);
    const json = (status: number, body: unknown) => {
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(JSON.stringify(body));
    };
    const html = (body: string) => {
      response.writeHead(200, { "Content-Type": "text/html" });
      response.end(`<!doctype html><title>Pretend payment company</title>${body}`);
    };

    // The two pages an artist sees.
    const checkout = checkouts.get(pathname.replace("/pay/", ""));
    if (checkout) return html(`<a href="${checkout.success_url}">Pay now</a>`);
    if (pathname.startsWith("/portal/")) return html("<h1>Your invoices</h1>");

    if (request.headers.authorization !== "Bearer e2e-only-polar-key") return json(401, {});
    const body = await readBody(request);
    const call = `${request.method} ${pathname}`;
    if (call === "POST /v1/products/") {
      const id = randomUUID();
      products.set(id, productSchema.parse(body));
      return json(201, { id });
    }
    if (call === "POST /v1/webhooks/endpoints") {
      return json(201, { id: randomUUID(), secret: SECRET });
    }
    if (call === "POST /v1/checkouts/") {
      const id = randomUUID();
      checkouts.set(id, checkoutSchema.parse(body));
      return json(201, { id, url: `${E2E_FAKE_POLAR_URL}/pay/${id}` });
    }
    if (call === "POST /v1/customer-sessions/") {
      const { external_customer_id } = portalSchema.parse(body);
      const url = `${E2E_FAKE_POLAR_URL}/portal/${external_customer_id}`;
      return json(201, { customer_portal_url: url });
    }
    const state = /^GET \/v1\/customers\/external\/([^/]+)\/state$/.exec(call);
    const subscription = state?.[1] ? subscriptions.get(state[1]) : undefined;
    if (subscription) {
      return json(200, { id: "customer-e2e", active_subscriptions: [subscription] });
    }
    return json(404, { error: "ResourceNotFound" });
  }

  const server = createServer((request, response) => {
    answer(request, response).catch(() => {
      response.writeHead(422).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(E2E_FAKE_POLAR_PORT, "localhost", resolve));

  /** Sends a signed message to LinkTrack, as Polar does after each change. */
  async function report(workspaceId: string, options: { secret?: string } = {}): Promise<number> {
    const id = randomUUID();
    const now = new Date();
    const timestamp = String(Math.floor(now.getTime() / 1000));
    const body = JSON.stringify({
      type: "subscription.updated",
      timestamp: now.toISOString(),
      data: {
        ...subscriptions.get(workspaceId),
        customer: { id: "customer-e2e", external_id: workspaceId },
      },
    });
    const key = Buffer.from((options.secret ?? SECRET).replace("whsec_", ""), "base64");
    const signature = createHmac("sha256", key)
      .update(`${id}.${timestamp}.${body}`)
      .digest("base64");
    const response = await fetch(`${E2E_MAIL_BASE_URL}/api/billing/webhook`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "webhook-id": id,
        "webhook-timestamp": timestamp,
        "webhook-signature": `v1,${signature}`,
      },
      body,
    });
    return response.status;
  }

  return {
    products: () => [...products.values()],
    /** What paying for the newest checkout of this workspace leads to. */
    pay(workspaceId: string) {
      const bought = [...checkouts.values()].findLast(
        (checkout) => checkout.external_customer_id === workspaceId,
      );
      if (!bought?.products[0]) throw new Error("this workspace has no checkout");
      subscriptions.set(workspaceId, {
        id: `sub-${randomUUID()}`,
        product_id: bought.products[0],
        status: "active",
        current_period_end: "2099-01-31T12:00:00Z",
        cancel_at_period_end: false,
      });
    },
    change(workspaceId: string, changes: Partial<Subscription>) {
      const current = subscriptions.get(workspaceId);
      if (!current) throw new Error("this workspace pays for nothing");
      subscriptions.set(workspaceId, { ...current, ...changes });
    },
    report,
    stop: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
