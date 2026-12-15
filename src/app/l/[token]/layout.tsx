import { connection } from "next/server";

/**
 * Listening pages have no static shell. The proxy gives every request a CSP
 * nonce, and Next.js can only add it to scripts it renders for that request:
 * a prerendered shell would carry framework scripts without a nonce, and the
 * strict CSP would block them. This covers every page under /l/[token].
 */
export const instant = false;

export default async function ListeningLayout({ children }: LayoutProps<"/l/[token]">) {
  await connection();
  return children;
}
