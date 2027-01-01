import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { ActionForm } from "@/components/action-form";
import { Button, buttonVariants } from "@/components/ui/button";
import { env } from "@/lib/env";
import { findInvited } from "@/server/auth/session";
import { INVITE_DAYS } from "@/server/domain/private-pool";
import { findPrivatePool, privatePoolsAreOff } from "@/server/repositories/private-pool-access";
import { readInvitation } from "@/server/services/private-pools";
import { joinAction, keepInvitationAction } from "./actions";
import { JoinForm } from "./join-form";

/** Waits for the token, like its layout: a layout's `instant` does not cover its pages. */
export const instant = false;

/** What a messenger shows is the same for every link, open or not, and names nobody (ADR-0012). */
export async function generateMetadata(): Promise<Metadata> {
  await connection();
  if (privatePoolsAreOff()) return {};
  const t = await getTranslations("join");
  const words = { title: t("metaTitle"), description: t("metaDescription") };
  return {
    ...words,
    openGraph: words,
    robots: { index: false, follow: false },
    // Not "no-referrer": listenResponseHeaders says why.
    referrer: "same-origin",
  };
}

/** An invitation to a private pool (ADR-0012). Opening it changes nothing; the button does. */
export default async function JoinPage({ params }: PageProps<"/join/[token]">) {
  await connection();
  if (privatePoolsAreOff()) notFound();
  const { token } = await params;
  const [t, invitation, visitor] = await Promise.all([
    getTranslations("join"),
    readInvitation(token),
    findInvited(),
  ]);
  if (!invitation) return <Over />;
  const { poolId, poolName, inviter, people, tracks } = invitation;
  const isIn = visitor !== null && (await findPrivatePool(visitor.user.id, poolId)) !== null;
  return (
    <Box>
      <div className="flex flex-col gap-1">
        <p className="text-muted-foreground">
          {t.rich("invites", { name: inviter, b: (name) => <bdi>{name}</bdi> })}
        </p>
        <h1 className="font-pixel text-4xl text-balance">
          <bdi>{poolName}</bdi>
        </h1>
      </div>
      <p>{t("inside", { people, tracks })}</p>
      <p className="text-sm text-muted-foreground">{t("what")}</p>
      {isIn ? (
        <>
          <p>{t("isIn")}</p>
          <Link href={`/pool/private/${poolId}`} className={buttonVariants({ size: "lg" })}>
            {t("open")}
          </Link>
        </>
      ) : visitor && !visitor.inPrivatePools ? (
        <div className="flex flex-col gap-2 border-t pt-5">
          <h2 className="font-pixel text-xl">{t("notThere.title")}</h2>
          <p className="text-sm">{t("notThere.text", { email: visitor.user.email })}</p>
        </div>
      ) : (
        <>
          <section aria-labelledby="before" className="flex flex-col gap-2 border-t pt-5">
            <h2 id="before" className="font-pixel text-lg">
              {t("learn.title")}
            </h2>
            <ul className="flex list-disc flex-col gap-2 ps-5 text-sm">
              <li>{t("learn.people")}</li>
              <li>{t("learn.artist")}</li>
              <li>{t("learn.promise")}</li>
            </ul>
          </section>
          {visitor ? (
            <JoinForm
              action={joinAction.bind(null, token)}
              name={visitor.profile?.publicName ?? null}
              suggested={visitor.user.name}
            />
          ) : (
            <ActionForm
              action={keepInvitationAction.bind(null, token)}
              className="flex flex-col gap-3"
            >
              <p className="text-sm">{t("account")}</p>
              {/* A refused address gets the same answer as an accepted one, so it is said up front. */}
              {env().PRIVATE_POOLS === "testers" ? (
                <p className="text-sm text-signal">{t("trying")}</p>
              ) : null}
              <Button type="submit" size="lg" name="way" value="sign-up">
                {t("signUp")}
              </Button>
              <Button type="submit" size="lg" name="way" value="sign-in" variant="outline">
                {t("signIn")}
              </Button>
            </ActionForm>
          )}
        </>
      )}
    </Box>
  );
}

const Box = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-col gap-5 pixel-box border bg-card p-6 wrap-anywhere">{children}</div>
);

/** The one answer for a link that lets nobody in, whatever the reason. */
async function Over() {
  const t = await getTranslations("join.over");
  return (
    <Box>
      <h1 className="font-pixel text-3xl text-balance">{t("title")}</h1>
      <p className="text-muted-foreground">{t("text", { days: INVITE_DAYS })}</p>
      <p className="text-sm">
        {t("isIn")}{" "}
        <Link
          href="/pool/private"
          prefetch={false}
          className="inline-block py-3 underline underline-offset-4"
        >
          {t("open")}
        </Link>
      </p>
    </Box>
  );
}
