import Link from "next/link";
import { giftGuideForAgeRange } from "@/lib/seo/gift-guide-links";

interface GiftGuideLinkProps {
  /** Age the page is about. With one, the best-fitting guide is linked by name. */
  ageRange?: { minMonths: number; maxMonths: number } | null;
  className?: string;
}

const LINK_CLASSES =
  "font-medium text-primary-700 underline underline-offset-4 hover:text-primary-900";

/**
 * One-line path from a review, list or guide to the gift guides.
 *
 * The pages parents land on from search (reviews, best-toys, buying guides) had
 * no link to any gift guide, so a gift shopper had to find /gift-guides from the
 * footer. Titles come from GIFT_GUIDES and are never retyped here.
 */
export function GiftGuideLink({ ageRange, className = "" }: GiftGuideLinkProps) {
  const guide = ageRange ? giftGuideForAgeRange(ageRange) : null;
  if (!guide) {
    return (
      <p className={`text-sm text-muted-foreground ${className}`}>
        Shopping for a gift? Browse our{" "}
        <Link href="/gift-guides" className={LINK_CLASSES}>
          gift guides by age
        </Link>
        .
      </p>
    );
  }
  return (
    <p className={`text-sm text-muted-foreground ${className}`}>
      Shopping for a gift?{" "}
      <Link href={`/gift-guides/${guide.slug}`} className={LINK_CLASSES}>
        {guide.title}
      </Link>{" "}
      <span aria-hidden="true">·</span>{" "}
      <Link href="/gift-guides" className={LINK_CLASSES}>
        All gift guides
      </Link>
    </p>
  );
}
