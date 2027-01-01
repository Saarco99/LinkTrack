import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { env } from "@/lib/env";
import { NOTICE_COOKIE, NOTICE_KEPT_SECONDS } from "@/lib/notice-link";
import { noticePathOr } from "@/lib/notice-paths";
import { findAccount } from "@/server/auth/session";

/**
 * Where a press on a notification leads (public/notifications.js): to its
 * page, or to the sign-in and then to its page. Only the pages in the list of
 * notice-link.ts, so nobody can make an address here that leads elsewhere.
 */
export async function GET(request: NextRequest): Promise<never> {
  const path = noticePathOr(request.nextUrl.searchParams.get("to")) ?? "/dashboard";
  if (await findAccount()) redirect(path);
  (await cookies()).set(NOTICE_COOKIE.name, path, {
    httpOnly: true,
    maxAge: NOTICE_KEPT_SECONDS,
    path: NOTICE_COOKIE.path,
    sameSite: "lax",
    secure: env().APP_URL.startsWith("https://"),
  });
  redirect("/sign-in");
}
