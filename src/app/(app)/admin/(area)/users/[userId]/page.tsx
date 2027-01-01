import { ActionForm } from "@/components/action-form";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { byteSizeLabel } from "@/lib/byte-size";
import { requireAdmin } from "@/server/auth/admin";
import { isLiveStatus } from "@/server/domain/billing";
import { getSubscription } from "@/server/repositories/billing-connection";
import { accountsWithSameMailbox } from "@/server/repositories/same-mailbox";
import { servedBytesFor } from "@/server/repositories/traffic";
import { getUserForAdminWithPlan } from "@/server/services/admin-users";
import { planNames } from "@/server/services/plan-names";
import { PlanBadges } from "../../plan-badges";
import { signOutEverywhereAction, suspendUserAction, unsuspendUserAction } from "../actions";
import { isPersonalCopy } from "@/server/services/licence";
import { PlanSection } from "./plan-section";
import { PoolBlockSection } from "./pool-block-section";
import { SuspendForm } from "./suspend-form";

const DAY = 86_400_000;

async function servedLast30Days(workspaceId: string | null): Promise<number> {
  return workspaceId ? servedBytesFor(workspaceId, new Date(Date.now() - 30 * DAY)) : 0;
}

export const instant = false;

export default async function AdminUserPage({ params }: PageProps<"/admin/users/[userId]">) {
  const { user: admin } = await requireAdmin();
  const { userId } = await params;
  const id = z.uuid().safeParse(userId);
  if (!id.success) notFound();
  const target = await getUserForAdminWithPlan(id.data);
  if (!target) notFound();
  const [t, format, names, served30d, subscription, sameMailbox] = await Promise.all([
    getTranslations("admin.user"),
    getFormatter(),
    planNames(),
    servedLast30Days(target.workspaceId),
    target.workspaceId ? getSubscription(target.workspaceId) : null,
    target.workspaceId ? accountsWithSameMailbox(target.workspaceId) : [],
  ]);
  const date = (value: Date | null) =>
    value ? format.dateTime(value, { dateStyle: "medium", timeStyle: "short" }) : t("never");
  const limit = target.workspacePlan?.storageLimitBytes ?? null;
  const used = byteSizeLabel(target.storageBytes);
  const isSelf = target.id === admin.id;

  const facts: [string, string][] = [
    [t("name"), target.name],
    [t("joined"), date(target.createdAt)],
    [t("lastSignIn"), date(target.lastSignInAt)],
    [t("sessions"), format.number(target.activeSessions)],
    [t("twoFactor"), target.twoFactorEnabled ? t("on") : t("off")],
    [t("storage"), limit === null ? used : t("usedOf", { used, limit: byteSizeLabel(limit) })],
    [t("served30d"), byteSizeLabel(served30d)],
    [t("role"), target.platformRole === "admin" ? t("roleAdmin") : t("roleArtist")],
  ];

  return (
    <section aria-labelledby="user-heading" className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Link
          href="/admin/users"
          className="tap-room text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          {t("back")}
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h2 id="user-heading" className="min-w-0 font-pixel text-xl break-all">
            {target.email}
          </h2>
          {target.workspacePlan ? (
            <PlanBadges workspacePlan={target.workspacePlan} names={names} />
          ) : null}
          {target.suspendedAt ? <Badge variant="destructive">{t("suspended")}</Badge> : null}
        </div>
      </div>

      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 pixel-box border bg-card p-4 sm:grid-cols-2">
        {facts.map(([label, value]) => (
          <div key={label} className="flex min-w-0 flex-col">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="break-words">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">{t("privacy")}</p>

      {sameMailbox.length > 0 ? (
        <div className="flex flex-col gap-2">
          <h3 className="font-pixel text-base">{t("sameMailbox")}</h3>
          <p className="text-sm text-muted-foreground">{t("sameMailboxExplain")}</p>
          <ul className="flex flex-col gap-1 text-sm">
            {sameMailbox.map((account) => (
              <li key={account.userId}>
                <Link
                  href={`/admin/users/${account.userId}`}
                  className="break-all underline underline-offset-4"
                >
                  {account.email}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {isPersonalCopy() ? null : (
        <PlanSection userId={target.id} workspaceId={target.workspaceId} names={names} />
      )}

      {target.suspendedAt ? (
        <div className="flex flex-col gap-3">
          <p>
            {t("suspendedSince", { when: date(target.suspendedAt) })}{" "}
            {target.suspendReason ? t("reasonWas", { reason: target.suspendReason }) : null}
          </p>
          {subscription && isLiveStatus(subscription.status) ? (
            <p className={subscription.cancelAtPeriodEnd ? undefined : "text-destructive"}>
              {subscription.cancelAtPeriodEnd ? t("stopsPaying") : t("stillPaying")}
            </p>
          ) : null}
          <ActionForm action={unsuspendUserAction.bind(null, target.id)}>
            <Button type="submit">{t("unsuspend")}</Button>
          </ActionForm>
        </div>
      ) : isSelf ? (
        <p className="text-muted-foreground">{t("cannotSuspendSelf")}</p>
      ) : (
        <div className="flex flex-col gap-3">
          <h3 className="font-pixel text-base">{t("suspendHeading")}</h3>
          <p className="text-sm text-muted-foreground">{t("suspendExplain")}</p>
          <SuspendForm action={suspendUserAction.bind(null, target.id)} />
        </div>
      )}

      <PoolBlockSection userId={target.id} />

      {target.canBeSignedOut && !isSelf ? (
        <ActionForm action={signOutEverywhereAction.bind(null, target.id)}>
          <Button type="submit" variant="outline">
            {t("signOutEverywhere")}
          </Button>
        </ActionForm>
      ) : null}

      <Link
        href={`/admin/audit?target=${target.id}`}
        className="tap-room text-sm underline-offset-4 hover:underline"
      >
        {t("history")}
      </Link>
    </section>
  );
}
