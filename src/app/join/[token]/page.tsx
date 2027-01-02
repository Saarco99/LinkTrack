import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { Button, buttonVariants } from "@/components/ui/button";
import { env } from "@/lib/env";
import { findInvited } from "@/server/auth/session";
import { INVITE_DAYS } from "@/server/domain/private-pool";
import { findPrivatePool, privatePoolsAreOff } from "@/server/repositories/private-pool-access";
import { readInvitation } from "@/server/services/private-pools";
import { joinAction, keepInvitationAction } from "./actions";
import { AccountForm, JoinForm } from "./join-form";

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
          {/* Every link of this page is a whole new document: its strict CSP must not stay for the app. */}
          <a href={`/pool/private/${poolId}`} className={buttonVariants({ size: "lg" })}>
            {t("open")}
          </a>
        </>
      ) : visitor && !visitor.inPrivatePools ? (
        <NotThere token={token} {...visitor.user} />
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
            <AccountForm action={keepInvitationAction.bind(null, token)}>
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
            </AccountForm>
          )}
        </>
      )}
    </Box>
  );
}

const Box = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-col gap-5 pixel-box border bg-card p-6 wrap-anywhere">{children}</div>
);

/** For an account that cannot join: why, as far as they can change it. */
async function NotThere({
  token,
  email,
  emailVerified,
}: {
  token: string;
  email: string;
  emailVerified: boolean;
}) {
  const t = await getTranslations("join.notThere");
  const { PRIVATE_POOLS: mode, SUPPORT_EMAIL: support } = env();
  // Once private pools are open to everybody, only an admin keeps somebody out.
  const why = !emailVerified ? "unconfirmed" : mode === "testers" ? "notOnList" : "blocked";
  return (
    <div className="flex flex-col items-start gap-2 border-t pt-5">
      <h2 className="font-pixel text-xl">{t("title")}</h2>
      <p className="text-sm">{t(why, { email })}</p>
      {why !== "blocked" ? (
        <SignOutButton to={`/join/${token}`}>{t("signOut")}</SignOutButton>
      ) : support ? (
        <p className="text-sm">{t("contact", { email: support })}</p>
      ) : null}
    </div>
  );
}

/** The one answer for a link that lets nobody in, whatever the reason. */
async function Over() {
  const t = await getTranslations("join.over");
  return (
    <Box>
      <h1 className="font-pixel text-3xl text-balance">{t("title")}</h1>
      <p className="text-muted-foreground">{t("text", { days: INVITE_DAYS })}</p>
      <p className="text-sm">
        {t("isIn")}{" "}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- a whole new document, as above */}
        <a href="/pool/private" className="inline-block py-3 underline underline-offset-4">
          {t("open")}
        </a>
      </p>
    </Box>
  );
}
