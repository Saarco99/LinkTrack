import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { PageTitle } from "@/components/page-title";
import { ChosenDoor, signUpHasDoors } from "@/components/public/pool-invite";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { env } from "@/lib/env";
import { privatePoolsAreOff } from "@/server/repositories/private-pool-access";
import { CheckInboxInstead } from "../../check-inbox";
import { GoogleSignInSection } from "../../google-sign-in-section";
import { SignUpForm } from "../sign-up-form";
import { SignUpOrClosed } from "../sign-up-or-closed";

// Sent in one piece, so nothing moves while it loads: see ../../layout.tsx.
export const instant = false;

type Props = PageProps<"/sign-up/listener">;

/**
 * Somebody opened a track that a listener shared (lib/pool-link.ts), or an
 * invitation to a private pool (lib/join-link.ts).
 */
async function cameFor({ searchParams }: Props): Promise<"shared" | "invited" | null> {
  const { shared, invited } = await searchParams;
  if (invited === "1" && !privatePoolsAreOff()) return "invited";
  return shared === "1" ? "shared" : null;
}

/** Also what a messenger shows for a shared track, so it names neither the track nor the artist. */
export async function generateMetadata(props: Props): Promise<Metadata> {
  await connection();
  const robots = { index: false };
  const reason = await cameFor(props);
  if (!reason) return { robots };
  const t = await getTranslations(`pool.signUp.${reason}`);
  const words = { title: t("title"), description: t("text") };
  return { ...words, robots, openGraph: words };
}

/** For people who only listen (ADR-0007): an account without a workspace. */
export default async function ListenerSignUpPage(props: Props) {
  await connection();
  const reason = await cameFor(props);
  const mode = reason === "invited" ? env().PRIVATE_POOLS : env().POOL_MODE;
  if (mode === "off") notFound();
  const [hasDoors, t, tAuth, tInbox] = await Promise.all([
    signUpHasDoors(),
    getTranslations("pool.signUp"),
    getTranslations("auth.signUp"),
    getTranslations("auth.checkInbox"),
  ]);
  // Somebody with a shared track or an invitation came for that, and is not asked what brings them.
  const choseDoor = hasDoors && reason === null;
  return (
    <CheckInboxInstead
      title={
        <PageTitle tagline="checkInbox" size="sm" focusable>
          {tInbox("title")}
        </PageTitle>
      }
    >
      <Card>
        <CardHeader>
          {choseDoor ? <ChosenDoor door="hear" /> : null}
          <CardTitle>
            <PageTitle tagline="poolSignUp" size="sm">
              {t("title")}
            </PageTitle>
          </CardTitle>
          {reason ? <p className="text-sm">{t(`${reason}.text`)}</p> : null}
          <CardDescription>{t(reason === "invited" ? "age" : "description")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {/* A refused address gets the same answer as an accepted one, so it is said up front. */}
          {mode === "testers" ? <p className="text-sm text-signal">{t("testers")}</p> : null}
          <SignUpOrClosed>
            <GoogleSignInSection side="listener" />
            <SignUpForm side="listener" />
          </SignUpOrClosed>
        </CardContent>
        <CardFooter className="flex-col items-start text-sm text-muted-foreground">
          <p>
            {tAuth("haveAccount")}{" "}
            <Link
              href="/sign-in"
              className="inline-block py-3 text-foreground underline underline-offset-4"
            >
              {tAuth("signInLink")}
            </Link>
          </p>
          {choseDoor ? null : (
            <p>
              {t("artist")}{" "}
              <Link
                href="/sign-up/artist"
                className="inline-block py-3 text-foreground underline underline-offset-4"
              >
                {t("artistLink")}
              </Link>
            </p>
          )}
        </CardFooter>
      </Card>
    </CheckInboxInstead>
  );
}
