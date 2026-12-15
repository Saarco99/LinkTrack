// Mailpit (docker-compose.dev.yml, and a CI service) catches every message the
// tests send. Other suites and people may use the same instance, so helpers
// find and delete only the messages a test sent, never the whole mailbox.
export const MAILPIT_SMTP_HOST = process.env.MAILPIT_SMTP_HOST ?? "localhost";
export const MAILPIT_SMTP_PORT = Number(process.env.MAILPIT_SMTP_PORT ?? 1025);
const MAILPIT_API_URL = process.env.MAILPIT_API_URL ?? "http://localhost:8025";

export interface CaughtMessage {
  id: string;
  headers: Record<string, string[]>;
  text: string;
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(new URL(path, MAILPIT_API_URL), init);
  if (!response.ok) throw new Error(`Mailpit answered ${response.status} for ${path}`);
  return (await response.json()) as T;
}

/** Waits until Mailpit holds exactly one message matching the search, then reads it. */
export async function waitForMessage(query: string, timeoutMs = 10_000): Promise<CaughtMessage> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const { messages } = await api<{ messages: { ID: string }[] }>(
      `/api/v1/search?query=${encodeURIComponent(query)}`,
    );
    const [first] = messages;
    if (messages.length > 1)
      throw new Error(`Mailpit holds ${messages.length} messages for ${query}`);
    if (first) {
      const [headers, message] = await Promise.all([
        api<Record<string, string[]>>(`/api/v1/message/${first.ID}/headers`),
        api<{ Text: string }>(`/api/v1/message/${first.ID}`),
      ]);
      return { id: first.ID, headers, text: message.Text };
    }
    if (Date.now() > deadline) throw new Error(`no message in Mailpit for ${query}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

export async function deleteMessages(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await fetch(new URL("/api/v1/messages", MAILPIT_API_URL), {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ IDs: ids }),
  });
}
