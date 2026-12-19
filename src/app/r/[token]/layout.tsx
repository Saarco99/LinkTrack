import { connection } from "next/server";

/**
 * Like listening pages, shared reports have no static shell: the proxy gives
 * every request a CSP nonce, which Next.js can only put on scripts it renders
 * for that request.
 */
export const instant = false;

export default async function ReportLayout({ children }: LayoutProps<"/r/[token]">) {
  await connection();
  return children;
}
