import { getTranslations } from "next-intl/server";
import { requirePrivatePools } from "@/server/auth/session";
import { INVITE_DAYS, mayTakeOut, privatePoolRights } from "@/server/domain/private-pool";
import type { PrivatePoolInside } from "@/server/repositories/private-pool-access";
import {
  listPeople,
  privatePoolDesk,
  type OpenInvitation,
  type PrivatePoolPerson,
} from "@/server/services/private-pools";
import { DeviceTime } from "@/components/device-time";
import { PixelIcon } from "@/components/pixel/icons";
import { OwnList, TakeBack } from "../../../own-list";
import {
  inviteAction,
  leaveAction,
  setManagerAction,
  takeBackAction,
  takeOutAction,
} from "../../actions";
import { EndButton } from "../../end-button";
import { PoolHead } from "../../pool-head";
import { poolOf } from "../../pool-of";
import { InviteForm } from "./invite-form";

/** Who is in a private pool. Whoever manages it also invites here, and takes people out. */
export default async function PrivatePoolPeoplePage({
  params,
  searchParams,
}: PageProps<"/pool/private/[poolId]/people">) {
  const { user } = await requirePrivatePools();
  const [pool, { made }] = await Promise.all([poolOf(user.id, params), searchParams]);
  const [t, people, desk] = await Promise.all([
    getTranslations("pool.private"),
    listPeople(user.id, pool.id),
    privatePoolDesk(user.id, pool.id),
  ]);
  const open = desk?.open ?? [];
  const isFull = desk !== null && desk.people + open.length >= desk.room;
  return (
    <>
      <PoolHead pool={pool} part="people" />
      {made === "1" && people.length === 1 && open.length === 0 ? (
        <p role="status" className="max-w-xl text-success">
          {t("made")}
        </p>
      ) : null}
      {desk?.rests ? (
        <p className="max-w-xl border-s-4 border-signal ps-4 text-sm">
          {t(pool.role === "maker" ? "rests" : "restsForManager")}
        </p>
      ) : desk ? (
        <section aria-labelledby="invite" className="flex max-w-xl flex-col gap-4">
          <h2 id="invite" className="font-pixel text-2xl">
            {t("invite.title")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t("invite.text", { days: INVITE_DAYS })}{" "}
            {t(desk.people > desk.room ? "invite.over" : "invite.room", {
              people: desk.people,
              room: desk.room,
            })}
          </p>
          <InviteForm
            action={inviteAction.bind(null, pool.id)}
            full={isFull ? t("invite.full", { room: desk.room }) : null}
          />
        </section>
      ) : null}
      {/* Also without any: the list says what happened to the last one. */}
      {desk ? (
        <OwnList id="open" title={t("open.title")}>
          {open.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("open.none")}</p>
          ) : (
            <ul className="flex flex-col divide-y border-y">
              {open.map((one) => (
                <Invited key={one.id} poolId={pool.id} invitation={one} rests={desk.rests} />
              ))}
            </ul>
          )}
        </OwnList>
      ) : null}
      <OwnList id="people" title={t("people.title")}>
        {pool.role === "maker" ? (
          <p className="text-sm text-muted-foreground">{t("people.hint")}</p>
        ) : null}
        <ul className="flex flex-col divide-y border-y">
          {people.map((person) => (
            <Person
              key={person.userId}
              pool={pool}
              person={person}
              isYou={person.userId === user.id}
              open={open.filter((one) => one.inviterId !== person.userId).length}
            />
          ))}
        </ul>
      </OwnList>
      {privatePoolRights(pool.role, pool.adders).leave ? (
        <EndButton
          id="leave"
          title={t("leave.title")}
          text={t("leave.text")}
          question={t("leave.question")}
          action={leaveAction.bind(null, pool.id)}
        >
          {t("leave.button")}
        </EndButton>
      ) : null}
    </>
  );
}

async function Invited({
  poolId,
  invitation,
  rests,
}: {
  poolId: string;
  invitation: OpenInvitation;
  /** The link lets nobody in while the pool does. */
  rests: boolean;
}) {
  const t = await getTranslations("pool.private.open");
  const name = invitation.forWhom ?? t("somebody");
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-4">
      <div className="min-w-0 flex-1 basis-48">
        <h3 className="font-medium wrap-anywhere">
          <bdi>{name}</bdi>
        </h3>
        <p className="text-sm wrap-anywhere text-muted-foreground">
          {t("from", { name: invitation.inviter })}
          {" · "}
          {rests ? (
            t("waits")
          ) : (
            <>
              {t("until")} <DeviceTime at={invitation.expiresAt} dayOnly />
            </>
          )}
        </p>
      </div>
      <TakeBack
        size="sm"
        action={takeBackAction.bind(null, poolId, invitation.id)}
        label={t("takeBackLabel", { name })}
        done={t("done")}
      >
        {t("takeBack")}
      </TakeBack>
    </li>
  );
}

async function Person({
  pool,
  person,
  isYou,
  open,
}: {
  pool: PrivatePoolInside;
  person: PrivatePoolPerson;
  isYou: boolean;
  /** Invitations that they could still have when they are taken out. Their own end with that. */
  open: number;
}) {
  const [t, tRoles] = await Promise.all([
    getTranslations("pool.private"),
    getTranslations("pool.roles"),
  ]);
  const { userId, name, work, role, cameWith } = person;
  const facts = [
    tRoles(work),
    role === "member" ? null : t(`roles.${role}`),
    isYou ? t("you") : null,
  ].filter((fact) => fact !== null);
  const isManager = role === "manager";
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-4">
      <PixelIcon name="user" className="size-6 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1 basis-48">
        <h3 className="font-medium wrap-anywhere">
          <bdi>{name}</bdi>
        </h3>
        <p className="text-sm text-muted-foreground">{facts.join(" · ")}</p>
        {cameWith ? (
          <p className="text-sm wrap-anywhere text-muted-foreground">
            {t("people.cameWith", {
              how: cameWith.forWhom === null ? "inviter" : cameWith.inviter ? "both" : "forWhom",
              forWhom: cameWith.forWhom ?? "",
              inviter: cameWith.inviter ?? "",
            })}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2 empty:hidden">
        {pool.role === "maker" && role !== "maker" ? (
          <TakeBack
            variant="ghost"
            size="sm"
            action={setManagerAction.bind(null, pool.id, userId, !isManager)}
            label={t(isManager ? "people.endManagerLabel" : "people.makeManagerLabel", { name })}
            done={t(isManager ? "people.isNoManagerNow" : "people.isManagerNow", { name })}
          >
            {t(isManager ? "people.endManager" : "people.makeManager")}
          </TakeBack>
        ) : null}
        {!isYou && mayTakeOut(pool.role, role) ? (
          <TakeBack
            size="sm"
            action={takeOutAction.bind(null, pool.id, userId)}
            label={t("people.takeOutLabel", { name })}
            done={t("people.isOut", { name, open })}
            question={t("people.takeOutQuestion", { name })}
          >
            {t("people.takeOut")}
          </TakeBack>
        ) : null}
      </div>
    </li>
  );
}
