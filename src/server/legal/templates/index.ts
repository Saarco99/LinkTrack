import type { LegalPageSlug } from "@/server/domain/legal-pages";
import { privacyTemplate } from "./privacy";
import { refundsTemplate } from "./refunds";
import { termsTemplate } from "./terms";

/**
 * Starting texts for the admin's legal pages. Nobody sees them outside the
 * admin area until an admin finishes and publishes one. They are documents
 * the admin rewrites, not interface copy, so they are not in next-intl.
 */
export const LEGAL_TEMPLATES: Record<LegalPageSlug, string> = {
  terms: termsTemplate,
  privacy: privacyTemplate,
  refunds: refundsTemplate,
};
