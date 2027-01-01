import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Disclosure } from "@/components/disclosure";
import { cn } from "@/lib/utils";
import { CHART_IS_SHOWN } from "@/server/domain/pool-chart";
import { FIRST_LISTENERS } from "@/server/domain/pool-for-you";
import { shownNumbers } from "@/server/domain/pool-feed";
import type { OwnTrackNumbers } from "@/server/services/pool-feed";

const CHART_RULES = ["points", "days", "out", "equal", "plan"] as const;

/** How places in the Top 10 are given, for everybody who wonders. */
export function ChartRules() {
  const t = useTranslations("pool.chart.rules");
  return (
    <ul className="flex list-disc flex-col gap-2 ps-5 text-sm">
      {CHART_RULES.map((rule) => (
        <li key={rule}>{t(rule)}</li>
      ))}
    </ul>
  );
}

const FOR_YOU_RULES = ["genres", "others", "first", "known", "day", "plan"] as const;

/** How "For you" puts tracks in order, and where to stop it from learning. */
export function ForYouRules() {
  const t = useTranslations("pool.forYou.rules");
  return (
    <ul className="flex list-disc flex-col gap-2 ps-5 text-sm">
      {FOR_YOU_RULES.map((rule) => (
        <li key={rule}>{t(rule, { count: FIRST_LISTENERS })}</li>
      ))}
      <li>
        {t.rich("off", {
          link: (words) => (
            <Link href="/pool/settings#learning" className="underline underline-offset-4">
              {words}
            </Link>
          ),
        })}
      </li>
    </ul>
  );
}

function Bars({
  title,
  colour,
  rows,
}: {
  title: string;
  colour: string;
  rows: readonly { label: string; value: number }[];
}) {
  const most = Math.max(1, ...rows.map((row) => row.value));
  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-pixel text-base">{title}</h3>
      <ul className="flex flex-col gap-2.5">
        {rows.map(({ label, value }) => (
          <li key={label} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-sm">
            <span>{label}</span>
            <span className="font-pixel text-base">{value}</span>
            <span aria-hidden className="col-span-2 flex h-2.5">
              <span
                className={cn("min-w-1", colour)}
                // The one thing that no class can say.
                style={{ width: `${(value / most) * 100}%` }}
              />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** All numbers of a track, for its artist alone. */
export function OwnNumbers({ numbers }: { numbers: OwnTrackNumbers }): ReactNode {
  const t = useTranslations("pool.feed.numbers");
  const tChart = useTranslations("pool.chart");
  const { listeners, likes, wouldPlay, wentOn, heardMost, place, roles } = numbers;
  if (shownNumbers(numbers) === null) return <p>{t("few")}</p>;
  return (
    <>
      <dl className="grid grid-cols-3 gap-2">
        {Object.entries({ listeners, likes, wouldPlay }).map(([name, value]) => (
          <div key={name} className="flex flex-col-reverse justify-end">
            <dt className="text-sm text-muted-foreground">
              {t(`big.${name as "listeners" | "likes" | "wouldPlay"}`)}
            </dt>
            <dd className="font-pixel text-3xl">{value}</dd>
          </div>
        ))}
      </dl>
      {place === null ? null : <p className="text-sm">{t("place", { place })}</p>}
      <Bars
        title={t("far.title")}
        colour="bg-primary"
        rows={[
          { label: t("far.short"), value: listeners },
          { label: t("far.wentOn"), value: wentOn },
          { label: t("far.most"), value: heardMost },
        ]}
      />
      <Bars
        title={t("who.title")}
        colour="bg-signal"
        rows={roles.map(({ role, listeners: value }) => ({ label: t(`who.${role}`), value }))}
      />
      <p className="text-sm text-muted-foreground">{t("only")}</p>
      {CHART_IS_SHOWN ? (
        <Disclosure heading={<h3 className="font-pixel text-base">{tChart("how")}</h3>}>
          <ChartRules />
        </Disclosure>
      ) : null}
    </>
  );
}
