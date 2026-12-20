import "server-only";
import { eq, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { planCatalog, planSetting } from "@/server/db/schema";
import {
  DEFAULT_PLAN_CATALOG,
  type PlanCatalog,
  planChanges,
  type PlanChange,
} from "@/server/domain/plan-settings";
import { PLAN_IDS } from "@/server/domain/plans";
import { recordAdminAudit } from "./admin-audit";
import type { Executor } from "./messages";

export interface StoredPlanCatalog {
  catalog: PlanCatalog;
  /** 0 until an admin saves the plans for the first time. */
  version: number;
}

/** The saved plan settings, or the defaults in the code when there are none. */
export async function loadPlanCatalog(executor: Executor = db()): Promise<StoredPlanCatalog> {
  // One query, so a save halfway through cannot pair old prices with a new currency.
  const rows = await executor
    .select({ site: planCatalog, setting: planSetting })
    .from(planCatalog)
    .innerJoin(planSetting, eq(planSetting.catalogId, planCatalog.id));
  const site = rows[0]?.site;
  if (!site) return { catalog: DEFAULT_PLAN_CATALOG, version: 0 };
  const plans = { ...DEFAULT_PLAN_CATALOG.plans };
  for (const { setting } of rows) {
    plans[setting.plan] = {
      name: setting.name,
      description: setting.description,
      storageMb: setting.storageMb,
      monthlyPriceMinor: setting.monthlyPriceMinor,
      yearlyPriceMinor: setting.yearlyPriceMinor,
    };
  }
  return {
    catalog: { currency: site.currency, showPrices: site.showPrices, plans },
    version: site.version,
  };
}

export type SavePlanCatalogResult =
  { ok: true; changes: PlanChange[] } | { ok: false; code: "changed_meanwhile" | "no_changes" };

/**
 * Saves every plan at once and writes the old and new values to the admin log.
 * `version` is the one the admin previewed against: when someone else saved
 * since, nothing is written.
 */
export async function savePlanCatalog(input: {
  catalog: PlanCatalog;
  version: number;
  actorUserId: string;
}): Promise<SavePlanCatalogResult> {
  const { catalog, version, actorUserId } = input;
  return db().transaction(async (tx) => {
    // One save at a time; on a new server there is no row to lock yet.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('plan_catalog'))`);
    const stored = await loadPlanCatalog(tx);
    if (stored.version !== version) return { ok: false, code: "changed_meanwhile" } as const;
    const changes = planChanges(stored.catalog, catalog);
    if (changes.length === 0) return { ok: false, code: "no_changes" } as const;

    const site = {
      currency: catalog.currency,
      showPrices: catalog.showPrices,
      version: version + 1,
      updatedBy: actorUserId,
      updatedAt: new Date(),
    };
    await tx
      .insert(planCatalog)
      .values(site)
      .onConflictDoUpdate({ target: planCatalog.id, set: site });
    for (const plan of PLAN_IDS) {
      const setting = catalog.plans[plan];
      await tx
        .insert(planSetting)
        .values({ plan, ...setting })
        .onConflictDoUpdate({ target: planSetting.plan, set: setting });
    }
    await recordAdminAudit(
      {
        actorUserId,
        action: "plan_settings_changed",
        targetType: "plan_catalog",
        details: { changes },
      },
      tx,
    );
    return { ok: true, changes } as const;
  });
}
