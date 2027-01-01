import Link from "next/link";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { PixelIcon, type PixelIconName } from "@/components/pixel/icons";
import { cn } from "@/lib/utils";
import { poolIsOpenToEverybody } from "@/server/services/listeners";
import { currentSignUpDecision } from "@/server/services/workspaces";

/*
 * The ways to the pool for visitors, once it is open to everybody (ADR-0007):
 * two doors, one for people who send music and one for people who listen.
 * Until then the pages show what they showed before.
 */

const DOORS = {
  send: { href: "/sign-up/artist", icon: "send", color: "text-primary" },
  hear: { href: "/sign-up/listener", icon: "headphones", color: "text-signal" },
} as const satisfies Record<string, { href: string; icon: PixelIconName; color: string }>;
type Door = keyof typeof DOORS;
const DOOR_NAMES = ["send", "hear"] as const satisfies readonly Door[];

/** Whether it is open is not known when the Docker image is built. */
async function isOpen(): Promise<boolean> {
  await connection();
  return poolIsOpenToEverybody();
}

/** Whether there are two ways to sign up. Where nobody can sign up, there is nothing to choose. */
export async function signUpHasDoors(): Promise<boolean> {
  return (await isOpen()) && (await currentSignUpDecision()).allowed;
}

/** "I want to send my music" and "I want to hear new music", each to its own form. */
export async function Doors({ className }: { className?: string }) {
  const t = await getTranslations("auth.doors");
  return (
    <div className="flex flex-col gap-4">
      <ul className={cn("grid gap-4", className)}>
        {DOOR_NAMES.map((door) => {
          const { href, icon, color } = DOORS[door];
          return (
            <li key={door} className="flex min-w-0">
              <Link
                href={href}
                className="pop-hover pixel-box flex min-w-0 flex-1 gap-4 border bg-card p-5 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                <PixelIcon name={icon} className={cn("size-7 shrink-0", color)} />
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="font-pixel text-lg leading-tight">{t(`${door}.title`)}</span>
                  <span className="text-sm text-muted-foreground">{t(`${door}.text`)}</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      <p className="text-sm text-muted-foreground">{t("both")}</p>
    </div>
  );
}

/** The doors in the place of `children`, the one way to sign up of before. */
export async function DoorsOr({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (await signUpHasDoors()) ? <Doors {...(className ? { className } : {})} /> : children;
}

/** On a form, where there are doors: the one somebody came through, and the way back to the question. */
export async function ChosenDoor({ door }: { door: Door }) {
  const t = await getTranslations("auth.doors");
  const { icon, color } = DOORS[door];
  return (
    <p className="flex items-center gap-3 border-2 border-border px-3 text-sm">
      <PixelIcon name={icon} className={cn("size-5 shrink-0", color)} />
      <span className="min-w-0 flex-1 py-2">{t(`${door}.title`)}</span>
      <Link href="/sign-up" className="inline-block shrink-0 py-3 underline underline-offset-4">
        {t.rich("change", { hidden: (chunks) => <span className="sr-only">{chunks}</span> })}
      </Link>
    </p>
  );
}

/** The way to the pool in one line, under the form to sign in. */
export async function PoolLine() {
  if (!(await isOpen())) return null;
  const t = await getTranslations("pool.invite");
  return (
    <p>
      {t("title")}{" "}
      <Link
        href={DOORS.hear.href}
        className="inline-block py-3 text-foreground underline underline-offset-4"
      >
        {t("link")}
      </Link>
    </p>
  );
}
