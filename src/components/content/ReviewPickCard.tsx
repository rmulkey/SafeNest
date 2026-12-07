import Link from "next/link";
import { BuyButton } from "@/components/affiliate/BuyButton";
import { ProductThumb } from "@/components/reviews/ProductThumb";
import { RecallFlag } from "@/components/recalls/RecallFlag";
import { manufacturerAgeGuidance } from "@/lib/content/format-age";
import { recallSearchStatement } from "@/lib/content/evidence";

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
  recallCheckedAt?: string | null;
  affiliateLinks?: { partnerId?: string; url: string; tag?: string }[] | null;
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

/**
 * A product pick inside an article body, with its buy button beside it.
 *
 * List posts previously had one buy path, the shelf at the bottom of the page,
 * so a reader had to scroll past all seven picks to act on the first. The card
 * is a component rather than a link in the body so the CTA inherits BuyButton's
 * rel="nofollow sponsored noopener". All wording comes from the shared copy
 * helpers; nothing here is hand-written claim text.
 */
export function ReviewPickCard({ review }: { review: ReviewPickData }) {
  const slug = review.slug.current;
  const link = review.affiliateLinks?.[0];
  return (
    <div className="my-6 flex flex-col rounded-xl border border-border bg-card shadow-sm">
      <Link
        href={`/reviews/${slug}`}
        className="group flex items-start gap-4 p-4"
        aria-label={review.productName}
      >
        <ProductThumb
          mainImage={review.mainImage}
          productName={review.productName}
          size={96}
        />
        <div className="min-w-0">
          <p className="font-medium text-foreground transition-colors group-hover:text-primary-600">
            {review.productName}
          </p>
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
            {recallSearchStatement(review.recallCheckedAt, Boolean(review.hasActiveRecall))}
          </p>
          {review.hasActiveRecall && (
            <p className="mt-2">
              <RecallFlag detail="see the review before buying" />
            </p>
          )}
        </div>
      </Link>
      {link?.url && (
        <div className="border-t border-border px-4 py-3">
          <BuyButton
            url={link.url}
            tag={link.tag || AMAZON_TAG}
            size="sm"
            productId={slug}
          />
        </div>
      )}
    </div>
  );
}
