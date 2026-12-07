/**
 * Amazon links that a person verified by hand (panel idea 5).
 *
 * WHY THIS EXISTS
 * The project's data-integrity rule allows an ASIN only after it is verified to
 * resolve to a live product page. A person who opens the exact product page,
 * signed in to the Associates account, and confirms the brand, model, variant
 * and age label satisfies that rule.
 *
 * No automated tool may look up or check these pages. Amazon's IP License
 * excludes "robots, or similar data gathering and extraction tools" (see
 * .agents/tasks/creators-api-check-2026-12-07/report.md, line 97). So a link
 * that carries a verifier and a date is skipped by every automated amazon.com
 * checker, and is never rewritten by one.
 *
 * Stored URLs carry no `tag=`: BuyButton's buildAmazonUrl appends the tag at
 * render time, so a stored tag would end up twice in the link.
 *
 * No "@/" imports: scripts load this file through `node --import tsx`.
 */

/** One `affiliateLinks[]` item on a toyReview, as stored and as the site reads it. */
export interface StoredAffiliateLink {
  _key?: string;
  _type?: string;
  partnerId?: string;
  url: string;
  tag?: string;
  label?: string;
  /** Person who opened the live product page and confirmed it matches. */
  verifiedBy?: string;
  /** Day they checked, YYYY-MM-DD. */
  verifiedAt?: string;
  /** No exact listing sold by the brand or Amazon: the search URL stays. */
  noExactListing?: boolean;
}

/** Standard ASIN format (same as scripts/apply-verified-asins.mjs). */
export const ASIN_RE = /^B[0-9A-Z]{9}$/;

/**
 * Reserved placeholder for samples and tests. It is never a real product, and
 * the apply script refuses to write it.
 */
export const PLACEHOLDER_ASIN = "B000000000";

/** The clean product-page URL for an ASIN, with no tag. */
export function amazonProductUrl(asin: string): string {
  return `https://www.amazon.com/dp/${asin}`;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** True only when a person's name and the day they checked are both recorded. */
export function isHandVerified(
  link: Pick<StoredAffiliateLink, "verifiedBy" | "verifiedAt"> | null | undefined
): boolean {
  if (!link) return false;
  const by = link.verifiedBy;
  const at = link.verifiedAt;
  return (
    typeof by === "string" &&
    by.trim() !== "" &&
    typeof at === "string" &&
    ISO_DAY.test(at)
  );
}

/**
 * The seller tip shown under the buy button when the owner found no exact
 * listing sold by the brand or Amazon. Null otherwise, so nothing renders.
 */
export function sellerTip(
  link: Pick<StoredAffiliateLink, "noExactListing"> | null | undefined,
  brand: string | null | undefined
): string | null {
  if (link?.noExactListing !== true) return null;
  const name = typeof brand === "string" ? brand.trim() : "";
  if (!name) return null;
  return `Check that the seller is ${name} or Amazon.`;
}

/** Columns of the owner's worksheet, in order. The apply script requires exactly these. */
export const WORKSHEET_COLUMNS = [
  "order",
  "group",
  "review_slug",
  "review_page",
  "product_name",
  "brand",
  "model_or_variant_from_review",
  "age_label_from_review",
  "current_link",
  "amazon_search_url",
  "asin",
  "no_exact_listing",
  "verified_by",
  "verified_at",
  "notes",
] as const;
