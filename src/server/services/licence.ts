import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { acceptedPublicKeys } from "@/server/licence/keys";
import {
  judgeLicence,
  verifyLicence,
  type LicenceFeature,
  type LicenceStanding,
  type VerifiedLicence,
} from "@/server/licence/token";

const log = logger.child({ component: "licence" });

/** Verified once per process: the token and the keys never change while it runs. */
let verified: { result: VerifiedLicence | null } | undefined;

function verifiedLicence(): VerifiedLicence | null {
  if (verified === undefined) {
    const token = env().LINKTRACK_LICENCE;
    verified = { result: token ? verifyLicence(token, acceptedPublicKeys(env().APP_URL)) : null };
  }
  return verified.result;
}

/** Whether this copy is licensed now; the end date is checked on every call. */
export function licenceStanding(now: Date = new Date()): LicenceStanding {
  return judgeLicence(verifiedLicence(), { appHost: new URL(env().APP_URL).hostname, now });
}

export function isPersonalCopy(now?: Date): boolean {
  return licenceStanding(now).mode === "personal";
}

export function licensedFeature(feature: LicenceFeature, now?: Date): boolean {
  const standing = licenceStanding(now);
  return standing.mode === "licensed" && standing.licence.features.includes(feature);
}

export interface AccountCap {
  max: number;
  /** A personal copy, whose one account is all it may have. */
  personal: boolean;
}

/** How many accounts this copy may have; null is no limit. */
export function accountCap(now?: Date): AccountCap | null {
  const standing = licenceStanding(now);
  if (standing.mode === "licensed" && standing.licence.features.includes("accounts")) {
    const { maxAccounts } = standing.licence;
    return maxAccounts === null ? null : { max: maxAccounts, personal: false };
  }
  return { max: 1, personal: true };
}

/** One line at start-up, so a missing licence on the hosted site is easy to spot. */
export function logLicenceAtStartup(): void {
  const standing = licenceStanding();
  if (standing.mode === "licensed") {
    log.info("licensed copy", {
      licensee: standing.licence.licensee,
      expiresAt: standing.licence.expiresAt,
      maxAccounts: standing.licence.maxAccounts,
    });
  } else {
    log.warn("personal copy: one account and everything in Basic (no valid licence)", {
      reason: standing.reason,
    });
  }
}
