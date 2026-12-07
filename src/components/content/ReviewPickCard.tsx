import Link from "next/link";
import type { ReactNode } from "react";
import { BuyButton } from "@/components/affiliate/BuyButton";
import { ProductThumb } from "@/components/reviews/ProductThumb";
import { RecallFlag } from "@/components/recalls/RecallFlag";
import { manufacturerAgeGuidance } from "@/lib/content/format-age";
import { recallSearchStatement } from "@/lib/content/evidence";
import { sellerTip, type StoredAffiliateLink } from "@/lib/affiliate/hand-verified";
import {
  recallMatchOnFile,
  type PastRecall,
  type PendingRecallRef,
} from "@/lib/recalls/search-window";

/** Fallback tag for legacy links stored without one. */
const AMAZON_TAG = "safeneststore-20";

/** A `reviewPick` block's review, as dereferenced by blogPostBySlugQuery. */
export interface ReviewPickData {
  _id: string;
  productName: string;
  slug: { current: string };
  brand?: string;
  safetyScore?: number;
  ageRange?: { minMonths: number; maxMonths: number };
  mainImage?: { asset: { _ref: string }; alt?: string } | null;
  hasActiveRecall?: boolean;
  /** RECALL_STATE_PROJECTION fields, read by recallSearchStatement. */
  recallCheckedAt?: string | null;
  recallSearchFrom?: string | null;
  recallSearchTo?: string | null;
  pendingRecalls?: PendingRecallRef[] | null;
  pastRecalls?: PastRecall[] | null;
  affiliateLinks?: StoredAffiliateLink[] | null;
}

/**
 * True only for a dereferenced review. An unresolved `{_type: "reference", _ref}`
 * (a query that does not follow the reference) or a dangling `null` fails, so
 * the caller renders nothing rather than a broken card.
 */
export function isResolvedReviewPick(value: unknown): value is ReviewPickData {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  const slug = v.slug as Record<string, unknown> | null | undefined;
  return (
    typeof v._id === "string" &&
    typeof v.productName === "string" &&
    !!slug &&
    typeof slug === "object" &&
    typeof slug.current === "string"
  );
}

/** The id of a pick card, so a summary row can jump to it. */
export function pickAnchorId(slug: string): string {
  return `pick-${slug}`;
}

/**
 * A product pick inside an article body, with its buy button beside it.
 *
 * List posts previously had one buy path, the shelf at the bottom of the page,
 * so a reader had to scroll past all seven picks to act on the first. The card
 * is a component rather than a link in the body so the CTA inherits BuyButton's
 * rel="nofollow sponsored noopener". All wording comes from the shared copy
 * helpers; nothing here is hand-written claim text.
 *
 * The card's heading is a real <h3> (the article's own "1. Name" heading when
 * ArticleBody passes one). The card used to be one link with
 * aria-label={productName}, which replaced the accessible name of everything
 * inside it, so screen readers never announced the recall line. Now only the
 * heading and the thumbnail link, the thumbnail is hidden from assistive tech
 * as a duplicate, and the age, score and recall lines are plain text.
 */
export function ReviewPickCard({
  review,
  heading,
}: {
  review: ReviewPickData;
  /** Heading content. Defaults to the product name. */
  heading?: ReactNode;
}) {
  const slug = review.slug.current;
  const link = review.affiliateLinks?.[0];
  const anchorId = pickAnchorId(slug);
  const headingId = `${anchorId}-heading`;
  const tip = sellerTip(link, review.brand);
  return (
    <section
      id={anchorId}
      aria-labelledby={headingId}
      className="my-6 flex scroll-mt-24 flex-col rounded-xl border border-border bg-card shadow-sm"
    >
      <div className="flex items-start gap-4 p-4">
        <Link href={`/reviews/${slug}`} tabIndex={-1} aria-hidden="true" className="shrink-0">
          <ProductThumb
            mainImage={review.mainImage}
            productName={review.productName}
            size={96}
          />
        </Link>
        <div className="min-w-0">
          <h3 id={headingId} className="text-lg font-semibold leading-snug text-foreground">
            <Link
              href={`/reviews/${slug}`}
              className="transition-colors hover:text-primary-600"
            >
              {heading ?? review.productName}
            </Link>
          </h3>
          {review.ageRange && (
            <p className="mt-1 text-sm text-muted-foreground">
              {manufacturerAgeGuidance(review.ageRange.minMonths, review.ageRange.maxMonths)}
            </p>
          )}
          {typeof review.safetyScore === "number" && (
            <p className="mt-1 text-sm">
              <span className="font-semibold text-secondary-700">
                Safety {review.safetyScore}
              </span>
              <span className="text-muted-foreground">/100</span>
            </p>
          )}
          <p className="mt-1 text-xs text-muted-foreground">
            {recallSearchStatement(review, recallMatchOnFile(review))}
          </p>
          {review.hasActiveRecall && (
            <p className="mt-2">
              <RecallFlag detail="see the review before buying" />
            </p>
          )}
        </div>
      </div>
      {link?.url && (
        <div className="border-t border-border px-4 py-3">
          <BuyButton
            url={link.url}
            tag={link.tag || AMAZON_TAG}
            size="sm"
            productId={slug}
          />
          {tip && <p className="mt-2 text-xs text-muted-foreground">{tip}</p>}
        </div>
      )}
    </section>
  );
}
